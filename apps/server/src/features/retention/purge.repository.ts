import type { Database } from "../../modules/database";
import { inBatches, placeholders } from "../../modules/database";

export interface WaitingPurge {
  key: string;
  job: string;
}

export class PurgeJobs {
  constructor(private readonly db: Database) {}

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

  async release(keys: readonly string[]): Promise<void> {
    for (const part of inBatches(keys)) {
      await this.db
        .prepare(`DELETE FROM purge_jobs WHERE key IN (${placeholders(part.length)})`)
        .bind(...part)
        .run();
    }
  }

  async waitingSince(before: number): Promise<number> {
    const row = await this.db
      .prepare("SELECT COUNT(*) AS n FROM purge_jobs WHERE queued_at < ?")
      .bind(before)
      .first<{ n: number }>();
    return row?.n ?? 0;
  }

  async waiting(): Promise<WaitingPurge[]> {
    const { results } = await this.db
      .prepare("SELECT key, job FROM purge_jobs ORDER BY queued_at")
      .all<WaitingPurge>();
    return results;
  }
}
