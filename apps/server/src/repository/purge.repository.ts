import { inBatches, placeholders } from "../shared/database";

/** A deletion waiting in the purge queue: its key and the message, as JSON. */
export interface WaitingPurge {
  key: string;
  job: string;
}

/**
 * The deletions sent to the purge queue and not seen done (migration 0010).
 * A row keeps the same deletion from being sent again while it waits; the
 * queue's consumer removes it once it is done.
 */
export class PurgeJobs {
  constructor(private readonly db: D1Database) {}

  /**
   * Records the deletions that are not waiting already, or have waited since
   * before `staleBefore` (their message may be lost). Returns the keys it
   * recorded: only those are to be sent.
   */
  async claim(jobs: readonly WaitingPurge[], now: number, staleBefore: number): Promise<string[]> {
    if (jobs.length === 0) return [];
    const statements = jobs.map(({ key, job }) =>
      this.db
        .prepare(
          `INSERT INTO purge_jobs (key, job, queued_at) VALUES (?1, ?2, ?3)
           ON CONFLICT (key) DO UPDATE SET job = excluded.job, queued_at = excluded.queued_at
            WHERE purge_jobs.queued_at < ?4
           RETURNING key`,
        )
        .bind(key, job, now, staleBefore),
    );
    const results = await this.db.batch<{ key: string }>(statements);
    return results.flatMap((result) => result.results.map((row) => row.key));
  }

  async done(key: string): Promise<void> {
    await this.db.prepare("DELETE FROM purge_jobs WHERE key = ?").bind(key).run();
  }

  /** Removes rows whose messages were never sent, so the next attempt records and sends them. */
  async release(keys: readonly string[]): Promise<void> {
    for (const part of inBatches(keys)) {
      await this.db
        .prepare(`DELETE FROM purge_jobs WHERE key IN (${placeholders(part.length)})`)
        .bind(...part)
        .run();
    }
  }

  /** Deletions sent before `before` and still not done. */
  async waitingSince(before: number): Promise<number> {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS n FROM purge_jobs WHERE queued_at < ?")
      .bind(before)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  /** Every deletion still waiting, oldest first. */
  async waiting(): Promise<WaitingPurge[]> {
    const { results } = await this.db
      .prepare("SELECT key, job FROM purge_jobs ORDER BY queued_at")
      .all<WaitingPurge>();
    return results;
  }
}
