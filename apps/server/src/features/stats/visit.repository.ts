import type { Database } from "../../modules/database";
import type { DayTotals } from "./presence.store";

export class VisitRepository {
  constructor(private readonly db: Database) {}

  async save(days: readonly DayTotals[]): Promise<void> {
    if (days.length === 0) return;
    await this.db.batch(
      days.map((totals) =>
        this.db
          .prepare(
            `INSERT INTO visit_days (day, views, visitors, peak_online, peak_at)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT (day) DO UPDATE SET views = excluded.views,
                                             visitors = excluded.visitors,
                                             peak_online = excluded.peak_online,
                                             peak_at = excluded.peak_at`,
          )
          .bind(totals.day, totals.views, totals.visitors, totals.peak, totals.peakAt),
      ),
    );
  }
}
