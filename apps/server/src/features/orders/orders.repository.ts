import type { Database } from "../../modules/database";
import { DAY_MS } from "../../shared/util/time";

export interface OrderRow {
  id: string;
  reference: string;
  offer_id: string;
  pass_id: string;
  kind: "new" | "extend";
  days: number;
  storage_bytes: number;
  amount_vnd: number;
  provider: string;
  chat_ref: string | null;
  state: "pending" | "paid";
  created_at: number;
  paid_at: number | null;
  applied_at: number | null;
}

const ORDER_COLUMNS = `id, reference, offer_id, pass_id, kind, days, storage_bytes, amount_vnd,
  provider, chat_ref, state, created_at, paid_at, applied_at`;

export class OrderRepository {
  constructor(private readonly db: Database) {}

  async insert(order: {
    id: string;
    reference: string;
    offerId: string;
    passId: string;
    kind: "new";
    days: number;
    storageBytes: number;
    amountVnd: number;
    provider: string;
    chatRef: string | null;
    createdAt: number;
  }): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT OR IGNORE INTO orders
           (id, reference, offer_id, pass_id, kind, days, storage_bytes, amount_vnd, provider,
            chat_ref, state, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .bind(
        order.id,
        order.reference,
        order.offerId,
        order.passId,
        order.kind,
        order.days,
        order.storageBytes,
        order.amountVnd,
        order.provider,
        order.chatRef,
        order.createdAt,
      )
      .run();
    return result.meta.changes === 1;
  }

  async find(id: string): Promise<OrderRow | null> {
    return this.db
      .prepare(`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = ?`)
      .bind(id)
      .first<OrderRow>();
  }

  async findByReference(reference: string): Promise<OrderRow | null> {
    return this.db
      .prepare(`SELECT ${ORDER_COLUMNS} FROM orders WHERE reference = ?`)
      .bind(reference)
      .first<OrderRow>();
  }

  async settle(order: { id: string; passId: string; days: number }, now: number): Promise<void> {
    await this.db.batch([
      this.db
        .prepare(
          `UPDATE orders SET state = 'paid', paid_at = ?1, chat_ref = NULL
            WHERE id = ?2 AND state = 'pending'`,
        )
        .bind(now, order.id),
      this.db
        .prepare(
          `UPDATE passes
              SET state = 'active',
                  paid_at = COALESCE(paid_at, ?1),
                  expires_at = MAX(COALESCE(expires_at, ?1), ?1) + ?2
            WHERE id = ?3
              AND EXISTS (SELECT 1 FROM orders
                           WHERE id = ?4 AND state = 'paid' AND applied_at IS NULL)`,
        )
        .bind(now, order.days * DAY_MS, order.passId, order.id),
      this.db
        .prepare(
          `UPDATE orders SET applied_at = ?1
            WHERE id = ?2 AND state = 'paid' AND applied_at IS NULL`,
        )
        .bind(now, order.id),
    ]);
  }

  async deleteUnpaidBefore(cutoff: number): Promise<number> {
    const result = await this.db
      .prepare("DELETE FROM orders WHERE state = 'pending' AND created_at < ?")
      .bind(cutoff)
      .run();
    return result.meta.changes;
  }
}
