import type { JobsEnv } from "../../config/env";
import { database } from "../../modules/database";
import type { BlobStore } from "../../modules/storage";
import { blobKeys, createBlobStore } from "../../modules/storage";
import { log } from "../../shared/log";
import { ConfigRepository } from "../../shared/repository/config.repository";
import { daysAgo, utcDay } from "../../shared/util/time";
import { AbuseRepository } from "../abuse/abuse.repository";
import { OrderRepository } from "../orders/orders.repository";
import { PassRepository } from "../pass/pass.repository";
import {
  EntryMisses,
  FreeUploads,
  SessionDirectory,
  SessionStarts,
} from "../session/session.repository";
import { PurgeJobs } from "./purge.repository";
import { PurgeService } from "./purge.service";
import type { RunRecord } from "./retention.repository";
import { RetentionRepository } from "./retention.repository";

const ORPHAN_POSITION = "orphans.cursor";

const ORPHAN_PAGE = 100;

export function orphansAmong(listed: readonly string[], live: ReadonlySet<string>): string[] {
  return listed.filter((uid) => !live.has(uid));
}

export function isBreakerTripped(orphans: number, limit: number): boolean {
  return orphans > limit;
}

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
    const freeDays = await this.freeUploads.deleteBefore(utcDay(startedAt) - 1);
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
