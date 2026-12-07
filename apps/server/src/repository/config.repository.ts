import type { Limits } from "@onesend/shared/contract";
import { PlusPrice } from "@onesend/shared/contract";
import { z } from "zod";

/**
 * Plans and settings: every number the service enforces is a row in D1, so a
 * limit is changed by editing data, never by editing code. The web app reads
 * the same rows through `GET /api/config`.
 */

export interface Plan {
  id: string;
  name: string;
  /** Lifetime of a session; for a key's session, the shortest it lives. */
  ttlSeconds: number;
  limits: Limits;
  /**
   * What a key of this plan allows. Null for a plan that is not sold as keys.
   * A key's days and space are what its buyer chose, kept with the key.
   */
  pass: { devices: number } | null;
}

const positive = z.number().int().positive();

const SettingsRows = z.object({
  default_plan: z.string().min(1),
  grant_ttl_seconds: z.number().int().min(60).max(3600),
  purge_settle_seconds: z.number().int().min(0).max(3600),
  lockout_steps: z.array(z.object({ failures: positive, seconds: positive })),
  lockout_hard_failures: positive,
  max_sessions_per_ip_per_day: positive,
  max_entry_misses_per_ip_per_hour: positive,
  entry_burst_misses: positive,
  entry_burst_seconds: positive,
  entry_block_seconds: positive,
  max_free_upload_bytes_per_day: positive,
  max_free_upload_bytes_per_network_per_day: positive,
  sweep_grace_seconds: z.number().int().min(0),
  sweep_batch: positive,
  orphan_grace_seconds: z.number().int().min(0),
  orphan_scan_pages: positive,
  orphan_breaker: positive,
  report_retention_days: positive,
  run_log_retention_days: positive,
  max_session_days: positive,
  unpaid_order_retention_days: positive,
  paid_order_retention_days: positive,
  revoked_device_retention_days: positive,
  // Its scheme is checked where it is used, so a bad address hides the slot instead of failing every setting.
  sponsor_contact: z.string().max(500),
  // Checked where it is used too: content a bank cannot carry offers no transfer instead of failing every setting.
  donation_memo: z.string().max(100),
  paid_plan: z.string().min(1),
  plus_days: z
    .object({ min: positive, max: positive })
    .refine((days) => days.min <= days.max, "min is more than max"),
  plus_storage_gib: z
    .array(positive)
    .min(1)
    .refine((steps) => steps.every((step, i) => i === 0 || steps[i - 1]! < step), "not ascending"),
  plus_price: PlusPrice,
});

export interface Settings {
  defaultPlan: string;
  grantTtlSeconds: number;
  purgeSettleSeconds: number;
  lockoutSteps: { failures: number; seconds: number }[];
  lockoutHardFailures: number;
  maxSessionsPerIpPerDay: number;
  /** Failed attempts to enter a session one network may make in an hour. */
  maxEntryMissesPerIpPerHour: number;
  /** Failed entries within `entryBurstSeconds` that block a network for `entryBlockSeconds`. */
  entryBurstMisses: number;
  entryBurstSeconds: number;
  /** How long a blocked network may not enter any session, from the failure that blocked it. */
  entryBlockSeconds: number;
  /** Bytes all sessions without a key may upload together in a UTC day. */
  maxFreeUploadBytesPerDay: number;
  /** Bytes sessions without a key may take from one network in a UTC day. */
  maxFreeUploadBytesPerNetworkPerDay: number;
  sweepGraceSeconds: number;
  sweepBatch: number;
  orphanGraceSeconds: number;
  orphanScanPages: number;
  orphanBreaker: number;
  reportRetentionDays: number;
  runLogRetentionDays: number;
  maxSessionDays: number;
  unpaidOrderRetentionDays: number;
  /** How long after a paid key ends the key, its orders, devices and file rows are kept. */
  paidOrderRetentionDays: number;
  revokedDeviceRetentionDays: number;
  /** Where to ask about sponsoring. Empty when the instance invites no sponsors. */
  sponsorContact: string;
  /**
   * The content of a donation by bank transfer, such as "UNG HO ONESEND".
   * Empty when the instance offers no transfer for donations.
   */
  donationMemo: string;
  /** The plan sold as keys. */
  paidPlan: string;
  /** The whole days a key may be bought for. */
  plusDays: { min: number; max: number };
  /** The space a key may be bought with, in GiB, smallest first. */
  plusStorageGib: number[];
  /** How a key's price follows its days and space; see `plusPrice`. */
  plusPrice: PlusPrice;
}

type PlanRow = {
  id: string;
  name: string;
  ttl_seconds: number;
  max_session_bytes: number;
  pass_devices: number | null;
};

export class ConfigRepository {
  constructor(private readonly db: D1Database) {}

  async settings(): Promise<Settings> {
    const { results } = await this.db
      .prepare("SELECT key, value FROM settings")
      .all<{ key: string; value: string }>();
    const raw: Record<string, unknown> = {};
    for (const row of results) raw[row.key] = JSON.parse(row.value);
    const rows = SettingsRows.parse(raw);
    return {
      defaultPlan: rows.default_plan,
      grantTtlSeconds: rows.grant_ttl_seconds,
      purgeSettleSeconds: rows.purge_settle_seconds,
      lockoutSteps: rows.lockout_steps,
      lockoutHardFailures: rows.lockout_hard_failures,
      maxSessionsPerIpPerDay: rows.max_sessions_per_ip_per_day,
      maxEntryMissesPerIpPerHour: rows.max_entry_misses_per_ip_per_hour,
      entryBurstMisses: rows.entry_burst_misses,
      entryBurstSeconds: rows.entry_burst_seconds,
      entryBlockSeconds: rows.entry_block_seconds,
      maxFreeUploadBytesPerDay: rows.max_free_upload_bytes_per_day,
      maxFreeUploadBytesPerNetworkPerDay: rows.max_free_upload_bytes_per_network_per_day,
      sweepGraceSeconds: rows.sweep_grace_seconds,
      sweepBatch: rows.sweep_batch,
      orphanGraceSeconds: rows.orphan_grace_seconds,
      orphanScanPages: rows.orphan_scan_pages,
      orphanBreaker: rows.orphan_breaker,
      reportRetentionDays: rows.report_retention_days,
      runLogRetentionDays: rows.run_log_retention_days,
      maxSessionDays: rows.max_session_days,
      unpaidOrderRetentionDays: rows.unpaid_order_retention_days,
      paidOrderRetentionDays: rows.paid_order_retention_days,
      revokedDeviceRetentionDays: rows.revoked_device_retention_days,
      sponsorContact: rows.sponsor_contact,
      donationMemo: rows.donation_memo,
      paidPlan: rows.paid_plan,
      plusDays: rows.plus_days,
      plusStorageGib: rows.plus_storage_gib,
      plusPrice: rows.plus_price,
    };
  }

  async plan(id: string): Promise<Plan | null> {
    // A plan is its space and its lifetime. The table's older columns
    // (max_file_bytes, max_files, max_devices, max_downloads, pass_storage_bytes)
    // are no longer read; they stay so that a version still running during a
    // deploy keeps working.
    const row = await this.db
      .prepare(
        `SELECT id, name, ttl_seconds, max_session_bytes, pass_devices
           FROM plans WHERE id = ?`,
      )
      .bind(id)
      .first<PlanRow>();
    if (!row) return null;
    let pass: Plan["pass"] = null;
    if (row.pass_devices !== null) pass = { devices: row.pass_devices };
    return {
      id: row.id,
      name: row.name,
      ttlSeconds: row.ttl_seconds,
      limits: { maxSessionBytes: row.max_session_bytes },
      pass,
    };
  }
}
