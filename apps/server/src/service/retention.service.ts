import type { JobsEnv } from "../env";
import type { BlobStore } from "../shared/provider/blob-store";
import { blobKeys, createBlobStore } from "../shared/provider/blob-store";

import { log } from "../shared/log";
import { AbuseRepository } from "../repository/abuse.repository";
import { ConfigRepository } from "../repository/config.repository";
import { OrderRepository } from "../repository/orders.repository";
import { PassRepository } from "../repository/pass.repository";
import { PurgeJobs } from "../repository/purge.repository";

import {
  EntryMisses,
  FreeUploads,
  SessionDirectory,
  SessionStarts,
} from "../repository/session.repository";
import { PurgeService } from "./purge.service";
import { isBreakerTripped, orphansAmong } from "./retention.policy";
import type { RunRecord } from "../repository/retention.repository";
import { RetentionRepository } from "../repository/retention.repository";
import { database } from "../shared/database";
import { daysAgo, utcDay } from "../shared/util/time";

const ORPHAN_POSITION = "orphans.cursor";

/** Sessions listed per page of the orphan scan. D1 accepts at most 100 bound values per query. */
const ORPHAN_PAGE = 100;

/**
 * The scheduled sweeps (the jobs Worker): the second layer of deletion.
 *
 * A session's end normally deletes it: its object ends it on time and sends
 * its deletion to the purge queue. The sweeps exist for what that leaves
 * behind when something fails: a session whose alarm stopped, blobs no
 * session claims, records past their retention. Each sweep works from current
 * state ("everything overdue now"), so a missed or repeated run does no harm.
 */
export class RetentionService {
  private readonly blobs: BlobStore;
  private readonly directory: SessionDirectory;
  private readonly config: ConfigRepository;
  private readonly reports: AbuseRepository;
  private readonly runs: RetentionRepository;
  private readonly orders: OrderRepository;
  private readonly passes: PassRepository;
  private readonly misses: EntryMisses;
  private readonly starts: SessionStarts;
  private readonly freeUploads: FreeUploads;
  private readonly purges: PurgeService;
  private readonly purgeJobs: PurgeJobs;

  constructor(env: JobsEnv) {
    this.blobs = createBlobStore(env);
    this.directory = new SessionDirectory(database(env));
    this.config = new ConfigRepository(database(env));
    this.reports = new AbuseRepository(database(env));
    this.runs = new RetentionRepository(database(env));
    this.orders = new OrderRepository(database(env));
    this.passes = new PassRepository(database(env));
    this.misses = new EntryMisses(database(env));
    this.starts = new SessionStarts(database(env));
    this.freeUploads = new FreeUploads(database(env));
    this.purges = new PurgeService(env);
    this.purgeJobs = new PurgeJobs(database(env));
  }

  /**
   * Every five minutes: sessions past their expiry that the directory does not
   * show as purged. Each goes to the purge queue, whose consumer nudges the
   * session object (`PurgeService`); one already waiting there is not sent again.
   */
  async sweepExpired(): Promise<RunRecord> {
    const startedAt = Date.now();
    const settings = await this.config.settings();
    const due = await this.directory.listDue(
      startedAt - settings.sweepGraceSeconds * 1000,
      settings.sweepBatch,
    );
    const sent = await this.purges.enqueue(
      due.map((session) => ({ kind: "session", uid: session.uid, code: session.code })),
      startedAt,
    );
    return this.finish({
      job: "expired",
      startedAt,
      checked: due.length,
      acted: sent,
      errors: 0,
      note: `queued ${sent}`,
    });
  }

  /**
   * Hourly: blobs under a session prefix that no live session claims. This is
   * the one deletion that does not pass through a session object, so it holds
   * back three ways: blobs must be older than the grace period, a failed
   * directory query aborts the run before anything is deleted, and an
   * unexpectedly large number of orphans trips a breaker.
   */
  async sweepOrphans(): Promise<RunRecord> {
    const startedAt = Date.now();
    const settings = await this.config.settings();

    let cursor = await this.runs.position(ORPHAN_POSITION);
    const orphans: string[] = [];
    let checked = 0;
    for (let page = 0; page < settings.orphanScanPages; page++) {
      const listing = await this.blobs.list({
        prefix: blobKeys.root(),
        delimiter: "/",
        limit: ORPHAN_PAGE,
        cursor,
      });
      const uids: string[] = [];
      for (const prefix of listing.prefixes) {
        const uid = blobKeys.uidOfSessionPrefix(prefix);
        if (uid) uids.push(uid);
        else log.warn("sweep.unexpected_prefix", { prefix });
      }
      checked += uids.length;
      orphans.push(...orphansAmong(uids, await this.directory.liveAmong(uids)));
      cursor = listing.cursor;
      if (cursor === null) break;
    }
    await this.runs.savePosition(ORPHAN_POSITION, cursor);

    if (isBreakerTripped(orphans.length, settings.orphanBreaker)) {
      log.error("sweep.orphan_breaker", {
        orphans: orphans.length,
        limit: settings.orphanBreaker,
      });
      return this.finish({
        job: "orphans",
        startedAt,
        checked,
        acted: 0,
        errors: 1,
        note: `breaker: ${orphans.length} orphaned sessions found, limit ${settings.orphanBreaker}; nothing deleted`,
      });
    }

    // The consumer deletes only blobs older than the grace period.
    const sent = await this.purges.enqueue(
      orphans.map((uid) => ({ kind: "orphan", uid })),
      startedAt,
    );
    return this.finish({
      job: "orphans",
      startedAt,
      checked,
      acted: sent,
      errors: 0,
      note: `queued ${sent}`,
    });
  }

  /**
   * Daily: closed reports and run records past their retention; orders never
   * paid and the keys they would have bought; keys paid for that ended long
   * enough ago, with their orders, devices and file rows; devices signed out
   * of a key; failed entries and session
   * starts older than a day (only the last hour or day is ever counted);
   * blocks of networks that have ended; and any directory row an older
   * version marked as purged instead of deleting.
   */
  async sweepRetention(): Promise<RunRecord> {
    const startedAt = Date.now();
    const settings = await this.config.settings();
    const sessions = await this.directory.deletePurged();
    const reports = await this.reports.deleteClosedBefore(
      daysAgo(startedAt, settings.reportRetentionDays),
    );
    const runs = await this.runs.deleteRunsBefore(daysAgo(startedAt, settings.runLogRetentionDays));
    const unpaidCutoff = daysAgo(startedAt, settings.unpaidOrderRetentionDays);
    const orders = await this.orders.deleteUnpaidBefore(unpaidCutoff);
    const keys = await this.passes.deleteUnpaidBefore(unpaidCutoff);
    const ended = await this.passes.deleteEndedBefore(
      daysAgo(startedAt, settings.paidOrderRetentionDays),
    );
    const devices = await this.passes.deleteRevokedDevicesBefore(
      daysAgo(startedAt, settings.revokedDeviceRetentionDays),
    );
    const misses = await this.misses.deleteBefore(daysAgo(startedAt, 1));
    const blocks = await this.misses.deleteBlocksEndedBefore(startedAt);
    const starts = await this.starts.deleteBefore(daysAgo(startedAt, 1));
    // Today's and yesterday's free-upload counts stay; older days are over.
    const freeDays = await this.freeUploads.deleteBefore(utcDay(startedAt) - 1);
    // Deletions still waiting in the purge queues after a day are kept there
    // and retried; this makes them seen.
    const stuck = await this.purgeJobs.waitingSince(daysAgo(startedAt, 1));
    if (stuck > 0) log.error("purge.waiting_over_a_day", { jobs: stuck });
    let errors = 0;
    if (stuck > 0) errors = 1;
    return this.finish({
      job: "retention",
      startedAt,
      checked: 0,
      acted:
        sessions +
        reports +
        runs +
        orders +
        keys +
        ended.keys +
        devices +
        misses +
        blocks +
        starts +
        freeDays,
      errors,
      note:
        `sessions ${sessions}, reports ${reports}, runs ${runs}, ` +
        `unpaid orders ${orders}, unpaid keys ${keys}, ` +
        `ended paid keys ${ended.keys} (orders ${ended.orders}), devices ${devices}, ` +
        `failed entries ${misses}, ended entry blocks ${blocks}, ` +
        `session starts ${starts}, free upload rows ${freeDays}, ` +
        `deletions waiting over a day ${stuck}`,
    });
  }

  private async finish(run: Omit<RunRecord, "finishedAt">): Promise<RunRecord> {
    const record: RunRecord = { ...run, finishedAt: Date.now() };
    await this.runs.recordRun(record);
    log.info("sweep.finished", {
      job: record.job,
      checked: record.checked,
      acted: record.acted,
      errors: record.errors,
      ms: record.finishedAt - record.startedAt,
    });
    return record;
  }
}
