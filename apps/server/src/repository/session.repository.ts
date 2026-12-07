import { MAX_BOUND_VALUES, placeholders } from "../shared/database";

/**
 * The session directory in D1: one row per session.
 *
 * It answers three questions without waking a session object: is this code in
 * use, which sessions are past their expiry, and does this blob prefix belong
 * to a live session. A row is inserted before a session accepts any data.
 */
export interface DirectoryEntry {
  uid: string;
  code: string;
  planId: string;
  /** The key the session was created with, if any. */
  passId: string | null;
  createdAt: number;
  expiresAt: number;
  creatorIpHash: string;
}

export class SessionDirectory {
  constructor(private readonly db: D1Database) {}

  /**
   * Claims a code for a new session. Returns false when a live session already
   * holds the code: the unique index on live codes is what allocates them.
   */
  async insert(entry: DirectoryEntry): Promise<boolean> {
    const result = await this.db
      .prepare(
        `INSERT OR IGNORE INTO sessions
           (uid, code, plan_id, pass_id, created_at, expires_at, creator_ip_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        entry.uid,
        entry.code,
        entry.planId,
        entry.passId,
        entry.createdAt,
        entry.expiresAt,
        entry.creatorIpHash,
      )
      .run();
    return result.meta.changes === 1;
  }

  async findLive(code: string): Promise<{ uid: string } | null> {
    return this.db
      .prepare("SELECT uid FROM sessions WHERE code = ? AND purged_at IS NULL")
      .bind(code)
      .first<{ uid: string }>();
  }

  /**
   * Deletes the row of a session of which nothing is left in the blob store,
   * which frees its code. An ended session leaves no row behind.
   */
  async forget(uid: string): Promise<void> {
    await this.db.prepare("DELETE FROM sessions WHERE uid = ?").bind(uid).run();
  }

  async updateExpiry(uid: string, expiresAt: number): Promise<void> {
    await this.db
      .prepare("UPDATE sessions SET expires_at = ? WHERE uid = ? AND purged_at IS NULL")
      .bind(expiresAt, uid)
      .run();
  }

  /** Sessions whose expiry passed before `before` and that are not recorded as purged. */
  async listDue(before: number, limit: number): Promise<{ uid: string; code: string }[]> {
    const { results } = await this.db
      .prepare(
        `SELECT uid, code FROM sessions
          WHERE purged_at IS NULL AND expires_at < ?
          ORDER BY expires_at LIMIT ?`,
      )
      .bind(before, limit)
      .all<{ uid: string; code: string }>();
    return results;
  }

  /** Which of the given session ids belong to a session that is not purged. At most 100 ids. */
  async liveAmong(uids: readonly string[]): Promise<Set<string>> {
    if (uids.length === 0) return new Set();
    if (uids.length > MAX_BOUND_VALUES) throw new RangeError("at most 100 ids at once");
    const { results } = await this.db
      .prepare(
        `SELECT uid FROM sessions WHERE purged_at IS NULL AND uid IN (${placeholders(uids.length)})`,
      )
      .bind(...uids)
      .all<{ uid: string }>();
    return new Set(results.map((row) => row.uid));
  }

  /**
   * Rows that an earlier version marked as purged instead of deleting them.
   * Nothing marks a row any more; this clears what an older version, after a
   * rollback, may have left.
   */
  async deletePurged(): Promise<number> {
    const result = await this.db.prepare("DELETE FROM sessions WHERE purged_at IS NOT NULL").run();
    return result.meta.changes;
  }
}

/**
 * When each network created its sessions (a keyed hash, never the address),
 * for the daily limit per network. It says nothing about the sessions
 * themselves, so they can leave no trace when they end; rows go after a day.
 */
export class SessionStarts {
  constructor(private readonly db: D1Database) {}

  async countSince(ipHash: string, since: number): Promise<number> {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS n FROM session_starts WHERE ip_hash = ? AND at >= ?")
      .bind(ipHash, since)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async record(ipHash: string, at: number): Promise<void> {
    await this.db
      .prepare("INSERT INTO session_starts (ip_hash, at) VALUES (?, ?)")
      .bind(ipHash, at)
      .run();
  }

  async deleteBefore(cutoff: number): Promise<number> {
    const result = await this.db
      .prepare("DELETE FROM session_starts WHERE at < ?")
      .bind(cutoff)
      .run();
    return result.meta.changes;
  }
}

/**
 * Failed attempts to enter a session, by network (a keyed hash, never the
 * address). A session without a password opens with its code alone, so a
 * network that keeps naming codes with no session behind them, or keeps
 * presenting wrong secrets, is refused for a while: that is what keeps the
 * codes of open sessions from being guessed. A burst of failures blocks the
 * network outright until a set time (`entry_blocks`).
 */
export class EntryMisses {
  constructor(private readonly db: D1Database) {}

  /**
   * Where a network stands, in one read: when its block ends (null when it
   * has none in force at `now`) and how many entries it failed since `since`.
   */
  async standing(
    ipHash: string,
    now: number,
    since: number,
  ): Promise<{ blockedUntil: number | null; misses: number }> {
    const row = await this.db
      .prepare(
        "SELECT (SELECT until FROM entry_blocks WHERE ip_hash = ?1 AND until > ?2) AS blocked_until, " +
          "(SELECT COUNT(*) FROM entry_misses WHERE ip_hash = ?1 AND at >= ?3) AS misses",
      )
      .bind(ipHash, now, since)
      .first<{ blocked_until: number | null; misses: number }>();
    return { blockedUntil: row?.blocked_until ?? null, misses: row?.misses ?? 0 };
  }

  /** The time of the network's failed entry at `offset` (0 = oldest) among those since `since`. */
  async missAt(ipHash: string, since: number, offset: number): Promise<number | null> {
    const row = await this.db
      .prepare(
        "SELECT at FROM entry_misses WHERE ip_hash = ? AND at >= ? ORDER BY at LIMIT 1 OFFSET ?",
      )
      .bind(ipHash, since, offset)
      .first<{ at: number }>();
    return row?.at ?? null;
  }

  /** Blocks a network until `until`. A block already in place that ends later is kept. */
  async block(ipHash: string, until: number): Promise<void> {
    await this.db
      .prepare(
        "INSERT INTO entry_blocks (ip_hash, until) VALUES (?, ?) " +
          "ON CONFLICT (ip_hash) DO UPDATE SET until = MAX(until, excluded.until)",
      )
      .bind(ipHash, until)
      .run();
  }

  async deleteBlocksEndedBefore(cutoff: number): Promise<number> {
    const result = await this.db
      .prepare("DELETE FROM entry_blocks WHERE until < ?")
      .bind(cutoff)
      .run();
    return result.meta.changes;
  }

  async countSince(ipHash: string, since: number): Promise<number> {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS n FROM entry_misses WHERE ip_hash = ? AND at >= ?")
      .bind(ipHash, since)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async record(ipHash: string, at: number): Promise<void> {
    await this.db
      .prepare("INSERT INTO entry_misses (ip_hash, at) VALUES (?, ?)")
      .bind(ipHash, at)
      .run();
  }

  async deleteBefore(cutoff: number): Promise<number> {
    const result = await this.db
      .prepare("DELETE FROM entry_misses WHERE at < ?")
      .bind(cutoff)
      .run();
    return result.meta.changes;
  }
}

/** The row of `free_uploads` that counts all free sessions together. */
const ALL_FREE = "*";

/** Which daily allowance a file did not fit in. */
export type FreeAllowance = "total" | "network";

/**
 * What sessions without a key have uploaded on a UTC day, all together and per
 * network (a keyed hash, never the address). See migration 0006.
 */
export class FreeUploads {
  constructor(private readonly db: D1Database) {}

  /**
   * Counts `bytes` against the day's allowances, if the network's and the
   * total both still have room for them. One statement, so two files declared
   * at once cannot both take the last of either. Returns the allowance that
   * had no room, or null when the bytes were counted.
   */
  async take(
    day: number,
    network: string,
    bytes: number,
    allowance: { total: number; network: number },
  ): Promise<FreeAllowance | null> {
    const result = await this.db
      .prepare(
        `INSERT INTO free_uploads (day, scope, bytes)
         SELECT ?1, scopes.scope, ?3
           FROM (SELECT ?2 AS scope UNION ALL SELECT '${ALL_FREE}') AS scopes
          WHERE ?3 + COALESCE((SELECT bytes FROM free_uploads WHERE day = ?1 AND scope = ?2), 0) <= ?4
            AND ?3 + COALESCE((SELECT bytes FROM free_uploads WHERE day = ?1 AND scope = '${ALL_FREE}'), 0) <= ?5
         ON CONFLICT (day, scope) DO UPDATE SET bytes = free_uploads.bytes + excluded.bytes`,
      )
      .bind(day, network, bytes, allowance.network, allowance.total)
      .run();
    if (result.meta.changes > 0) return null;
    // Refused: say which one, for the message. Read after the fact, so it is a hint only.
    const used = await this.used(day, network);
    if (used.network + bytes > allowance.network) return "network";
    return "total";
  }

  /** Gives back what `take` counted, for a file that was refused after all. */
  async giveBack(day: number, network: string, bytes: number): Promise<void> {
    await this.db
      .prepare(
        `UPDATE free_uploads SET bytes = MAX(0, bytes - ?3)
          WHERE day = ?1 AND scope IN (?2, '${ALL_FREE}')`,
      )
      .bind(day, network, bytes)
      .run();
  }

  /** What the day has counted so far, all together and for one network. */
  async used(day: number, network: string): Promise<{ total: number; network: number }> {
    const { results } = await this.db
      .prepare(
        `SELECT scope, bytes FROM free_uploads WHERE day = ? AND scope IN (?, '${ALL_FREE}')`,
      )
      .bind(day, network)
      .all<{ scope: string; bytes: number }>();
    const of = (scope: string) => results.find((row) => row.scope === scope)?.bytes ?? 0;
    return { total: of(ALL_FREE), network: of(network) };
  }

  async deleteBefore(day: number): Promise<number> {
    const result = await this.db.prepare("DELETE FROM free_uploads WHERE day < ?").bind(day).run();
    return result.meta.changes;
  }
}
