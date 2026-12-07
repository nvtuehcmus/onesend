import { blobBytes } from "../shared/database";

/** Sponsor rows and their view counts. See shared/database/migrations/0003_sponsors.sql. */

export interface SponsorRow {
  id: string;
  name: string;
  url: string;
}

export interface StoredLogo {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
}

// A sponsor is shown from starts_at until ends_at. Of several whose periods
// cover the same moment, the one that started last is shown.
const SHOWN = "starts_at <= ?1 AND ends_at > ?1";

export class SponsorRepository {
  constructor(private readonly db: D1Database) {}

  /** The sponsor shown at `now`, if any. */
  async shown(now: number): Promise<SponsorRow | null> {
    return this.db
      .prepare(
        `SELECT id, name, url FROM sponsors
          WHERE ${SHOWN}
          ORDER BY starts_at DESC, id
          LIMIT 1`,
      )
      .bind(now)
      .first<SponsorRow>();
  }

  /** The logo of `id`, only while that sponsor is the one shown at `now`. */
  async shownLogo(id: string, now: number): Promise<StoredLogo | null> {
    const current = await this.shown(now);
    if (current?.id !== id) return null;
    const row = await this.db
      .prepare("SELECT logo, logo_type FROM sponsors WHERE id = ?")
      .bind(id)
      .first<{ logo: unknown; logo_type: string }>();
    if (!row) return null;
    return { bytes: blobBytes(row.logo), type: row.logo_type };
  }

  async countView(id: string, day: string): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO sponsor_views (sponsor_id, day, views) VALUES (?, ?, 1)
         ON CONFLICT (sponsor_id, day) DO UPDATE SET views = views + 1`,
      )
      .bind(id, day)
      .run();
  }
}
