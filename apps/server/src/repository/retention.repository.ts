export interface RunRecord {
  job: string;
  startedAt: number;
  finishedAt: number;
  /** Items the run looked at. */
  checked: number;
  /** Items the run deleted or corrected. */
  acted: number;
  errors: number;
  note: string;
}

/** Run log and saved positions of the sweeps. */
export class RetentionRepository {
  constructor(private readonly db: D1Database) {}

  async recordRun(run: RunRecord): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO retention_runs (job, started_at, finished_at, checked, acted, errors, note)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(run.job, run.startedAt, run.finishedAt, run.checked, run.acted, run.errors, run.note)
      .run();
  }

  async deleteRunsBefore(cutoff: number): Promise<number> {
    const result = await this.db
      .prepare("DELETE FROM retention_runs WHERE started_at < ?")
      .bind(cutoff)
      .run();
    return result.meta.changes;
  }

  /** Where a sweep stopped last time. Null means "start from the beginning". */
  async position(key: string): Promise<string | null> {
    const row = await this.db
      .prepare("SELECT value FROM sweep_state WHERE key = ?")
      .bind(key)
      .first<{ value: string }>();
    return row?.value ?? null;
  }

  async savePosition(key: string, value: string | null): Promise<void> {
    if (value === null) {
      await this.db.prepare("DELETE FROM sweep_state WHERE key = ?").bind(key).run();
      return;
    }
    await this.db
      .prepare(
        `INSERT INTO sweep_state (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
      )
      .bind(key, value)
      .run();
  }
}
