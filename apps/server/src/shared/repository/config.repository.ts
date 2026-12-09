import { z } from "zod";

import type { Database } from "../../modules/database";
import type { Limits } from "../contract";
import { PlusPrice } from "../contract";

export interface Plan {
  id: string;
  name: string;
  ttlSeconds: number;
  limits: Limits;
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
  sponsor_contact: z.string().max(500),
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
  maxEntryMissesPerIpPerHour: number;
  entryBurstMisses: number;
  entryBurstSeconds: number;
  entryBlockSeconds: number;
  maxFreeUploadBytesPerDay: number;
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
  paidOrderRetentionDays: number;
  revokedDeviceRetentionDays: number;
  sponsorContact: string;
  donationMemo: string;
  paidPlan: string;
  plusDays: { min: number; max: number };
  plusStorageGib: number[];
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
  constructor(private readonly db: Database) {}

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
