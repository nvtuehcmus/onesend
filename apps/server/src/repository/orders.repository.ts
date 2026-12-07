import { DAY_MS } from "../shared/util/time";

/**
 * Orders in D1: buying a key for the days and the space the buyer chose. Rows
 * of the earlier `extend` kind added days to a key; none is created any more.
 */

export interface OrderRow {
  id: string;
  reference: string;
  offer_id: string;
  pass_id: string;
  kind: "new" | "extend";
  days: number;
  /** The space the order buys. 0 on orders placed before a key's space was chosen. */
  storage_bytes: number;
  amount_vnd: number;
  provider: string;
  /** The conversation in the chat it was placed in, until it is paid. */
  chat_ref: string | null;
  state: "pending" | "paid";
  created_at: number;
  paid_at: number | null;
  applied_at: number | null;
}

const ORDER_COLUMNS = `id, reference, offer_id, pass_id, kind, days, storage_bytes, amount_vnd,
  provider, chat_ref, state, created_at, paid_at, applied_at`;

export class OrderRepository {
  constructor(private readonly db: D1Database) {}

  /** Records a new order. False when its reference is already taken; draw another. */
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

  /** The order a payment names, by the reference the buyer was given. */
  async findByReference(reference: string): Promise<OrderRow | null> {
    return this.db
      .prepare(`SELECT ${ORDER_COLUMNS} FROM orders WHERE reference = ?`)
      .bind(reference)
      .first<OrderRow>();
  }

  /**
   * Marks an order paid and adds its days to its key, in one transaction. The
   * order then no longer says which conversation it came from.
   *
   * The days are added to what the key has left, or start now when it has
   * nothing left (or was never paid). `applied_at` is set in the same
   * transaction, so settling an order twice (a repeated notice from a payment
   * provider, say) adds its days once.
   */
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

  /** Orders that were never paid, older than the cutoff. */
  async deleteUnpaidBefore(cutoff: number): Promise<number> {
    const result = await this.db
      .prepare("DELETE FROM orders WHERE state = 'pending' AND created_at < ?")
      .bind(cutoff)
      .run();
    return result.meta.changes;
  }
}
