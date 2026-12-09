import type { Database } from "../../modules/database";

export interface RunRecord {
  job: string;
  startedAt: number;
  finishedAt: number;
  checked: number;
  acted: number;
  errors: number;
  note: string;
}

export class RetentionRepository {
  constructor(private readonly db: Database) {}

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
