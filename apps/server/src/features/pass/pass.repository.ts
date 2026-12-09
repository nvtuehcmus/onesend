import type { Database } from "../../modules/database";

export interface PassRow {
  id: string;
  plan_id: string;
  state: "unpaid" | "active";
  max_devices: number;
  storage_bytes: number;
  used_bytes: number;
  created_at: number;
  paid_at: number | null;
  expires_at: number | null;
}

export interface PassDeviceRow {
  id: string;
  pass_id: string;
  label: string;
  created_at: number;
  last_seen_at: number;
}

const PASS_COLUMNS = `id, plan_id, state, max_devices, storage_bytes, used_bytes, created_at,
  paid_at, expires_at`;
const DEVICE_COLUMNS = `id, pass_id, label, created_at, last_seen_at`;

export class PassRepository {
  constructor(private readonly db: Database) {}

  async insertUnpaid(pass: {
    id: string;
    keyHash: string;
    planId: string;
    maxDevices: number;
    storageBytes: number;
    createdAt: number;
  }): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO passes (id, key_hash, plan_id, state, max_devices, storage_bytes, created_at)
         VALUES (?, ?, ?, 'unpaid', ?, ?, ?)`,
      )
      .bind(pass.id, pass.keyHash, pass.planId, pass.maxDevices, pass.storageBytes, pass.createdAt)
      .run();
  }

  async find(id: string): Promise<PassRow | null> {
    return this.db
      .prepare(`SELECT ${PASS_COLUMNS} FROM passes WHERE id = ?`)
      .bind(id)
      .first<PassRow>();
  }

  async findByKeyHash(keyHash: string): Promise<PassRow | null> {
    return this.db
      .prepare(`SELECT ${PASS_COLUMNS} FROM passes WHERE key_hash = ?`)
      .bind(keyHash)
      .first<PassRow>();
  }

  async addDevice(
    device: { id: string; passId: string; tokenHash: string; label: string; now: number },
    maxDevices: number,
  ): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT INTO pass_devices (id, pass_id, token_hash, label, created_at, last_seen_at)
         SELECT ?1, ?2, ?3, ?4, ?5, ?5
          WHERE (SELECT COUNT(*) FROM pass_devices
                  WHERE pass_id = ?2 AND revoked_at IS NULL) < ?6`,
      )
      .bind(device.id, device.passId, device.tokenHash, device.label, device.now, maxDevices)
      .run();
    return result.meta.changes === 1;
  }

  async findActiveDevice(tokenHash: string): Promise<PassDeviceRow | null> {
    return this.db
      .prepare(
        `SELECT ${DEVICE_COLUMNS} FROM pass_devices WHERE token_hash = ? AND revoked_at IS NULL`,
      )
      .bind(tokenHash)
      .first<PassDeviceRow>();
  }

  async activeDevices(passId: string): Promise<PassDeviceRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT ${DEVICE_COLUMNS} FROM pass_devices
          WHERE pass_id = ? AND revoked_at IS NULL ORDER BY created_at`,
      )
      .bind(passId)
      .all<PassDeviceRow>();
    return results;
  }

  async touchDevice(id: string, now: number): Promise<void> {
    await this.db
      .prepare("UPDATE pass_devices SET last_seen_at = ? WHERE id = ?")
      .bind(now, id)
      .run();
  }

  async revokeDevice(passId: string, deviceId: string, now: number): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE pass_devices SET revoked_at = COALESCE(revoked_at, ?)
          WHERE id = ? AND pass_id = ?`,
      )
      .bind(now, deviceId, passId)
      .run();
    return result.meta.changes === 1;
  }

  async useBytes(passId: string, bytes: number): Promise<boolean> {
    const result = await this.db
      .prepare(
        `UPDATE passes SET used_bytes = used_bytes + ?2
          WHERE id = ?1 AND used_bytes + ?2 <= storage_bytes`,
      )
      .bind(passId, bytes)
      .run();
    return result.meta.changes === 1;
  }

  async giveBackBytes(passId: string, bytes: number): Promise<void> {
    await this.db
      .prepare("UPDATE passes SET used_bytes = MAX(0, used_bytes - ?2) WHERE id = ?1")
      .bind(passId, bytes)
      .run();
  }

  async deleteUnpaidBefore(cutoff: number): Promise<number> {
    const result = await this.db
      .prepare(
        `DELETE FROM passes
          WHERE state = 'unpaid' AND created_at < ?
            AND id NOT IN (SELECT pass_id FROM orders)`,
      )
      .bind(cutoff)
      .run();
    return result.meta.changes;
  }

  async deleteRevokedDevicesBefore(cutoff: number): Promise<number> {
    const result = await this.db
      .prepare("DELETE FROM pass_devices WHERE revoked_at IS NOT NULL AND revoked_at < ?")
      .bind(cutoff)
      .run();
    return result.meta.changes;
  }

  async deleteEndedBefore(cutoff: number): Promise<{ keys: number; orders: number }> {
    const ended = "SELECT id FROM passes WHERE state = 'active' AND expires_at < ?1";
    const [orders, , , keys] = await this.db.batch([
      this.db.prepare(`DELETE FROM orders WHERE pass_id IN (${ended})`).bind(cutoff),
      this.db.prepare(`DELETE FROM pass_devices WHERE pass_id IN (${ended})`).bind(cutoff),
      this.db.prepare(`DELETE FROM pass_files WHERE pass_id IN (${ended})`).bind(cutoff),
      this.db.prepare("DELETE FROM passes WHERE state = 'active' AND expires_at < ?1").bind(cutoff),
    ]);
    return { keys: keys?.meta.changes ?? 0, orders: orders?.meta.changes ?? 0 };
  }
}
