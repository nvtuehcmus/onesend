import type { Database } from "../../modules/database";
import { blobBytes } from "../../modules/database";

export interface SponsorRow {
  id: string;
  name: string;
  url: string;
}

export interface StoredLogo {
  bytes: Uint8Array<ArrayBuffer>;
  type: string;
}

const SHOWN = "starts_at <= ?1 AND ends_at > ?1";

export class SponsorRepository {
  constructor(private readonly db: Database) {}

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
