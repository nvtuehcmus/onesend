export interface DayTotals {
  day: string;
  views: number;
  visitors: number;
  peak: number;
  peakAt: number | null;
}

interface ShownDay {
  day: string;
  visitors: number;
  peak: number;
}

interface Schedule {
  broadcastAt: number | null;
  dirtySince: number | null;
  flushedAt: number;
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS days (
    day      TEXT PRIMARY KEY,
    views    INTEGER NOT NULL DEFAULT 0,
    visitors INTEGER NOT NULL DEFAULT 0,
    peak     INTEGER NOT NULL DEFAULT 0,
    peak_at  INTEGER
  ) WITHOUT ROWID;
`;

const BROADCAST_AT_KEY = "broadcastAt";
const DIRTY_SINCE_KEY = "dirtySince";
const FLUSHED_AT_KEY = "flushedAt";

export class PresenceStore {
  private shownDay: ShownDay | null = null;
  private total: number | null = null;
  private schedule: Schedule | null = null;
  private changeCount = 0;

  constructor(private readonly storage: DurableObjectStorage) {
    storage.sql.exec(SCHEMA);
  }

  private get sql(): SqlStorage {
    return this.storage.sql;
  }

  count(day: string, view: boolean, visitor: boolean): void {
    this.sql.exec(
      `INSERT INTO days (day, views, visitors) VALUES (?, ?, ?)
       ON CONFLICT (day) DO UPDATE SET views = views + excluded.views,
                                       visitors = visitors + excluded.visitors`,
      day,
      Number(view),
      Number(visitor),
    );
    if (!visitor) return;
    if (this.shownDay !== null && this.shownDay.day === day) this.shownDay.visitors += 1;
    if (this.total !== null) this.total += 1;
  }

  notePeak(day: string, online: number, at: number): boolean {
    const shown = this.shown(day);
    if (online <= shown.peak) return false;
    this.sql.exec(
      `INSERT INTO days (day, peak, peak_at) VALUES (?, ?, ?)
       ON CONFLICT (day) DO UPDATE SET peak = excluded.peak, peak_at = excluded.peak_at`,
      day,
      online,
      at,
    );
    shown.peak = online;
    return true;
  }

  visitors(day: string): number {
    return this.shown(day).visitors;
  }

  totalVisitors(): number {
    if (this.total !== null) return this.total;
    const total =
      this.sql
        .exec<{ total: number }>("SELECT COALESCE(SUM(visitors), 0) AS total FROM days")
        .toArray()[0]?.total ?? 0;
    this.total = total;
    return total;
  }

  daysFrom(day: string): DayTotals[] {
    return this.sql
      .exec<{
        day: string;
        views: number;
        visitors: number;
        peak: number;
        peak_at: number | null;
      }>("SELECT day, views, visitors, peak, peak_at FROM days WHERE day >= ? ORDER BY day", day)
      .toArray()
      .map((row) => ({
        day: row.day,
        views: row.views,
        visitors: row.visitors,
        peak: row.peak,
        peakAt: row.peak_at,
      }));
  }

  private shown(day: string): ShownDay {
    if (this.shownDay !== null && this.shownDay.day === day) return this.shownDay;
    const row = this.sql
      .exec<{ visitors: number; peak: number }>(
        "SELECT visitors, peak FROM days WHERE day = ?",
        day,
      )
      .toArray()[0];
    const shown = { day, visitors: row?.visitors ?? 0, peak: row?.peak ?? 0 };
    this.shownDay = shown;
    return shown;
  }

  broadcastAt(): number | null {
    return this.kept().broadcastAt;
  }

  setBroadcastAt(at: number | null): void {
    const schedule = this.kept();
    if (at === null) this.storage.kv.delete(BROADCAST_AT_KEY);
    else this.storage.kv.put(BROADCAST_AT_KEY, at);
    schedule.broadcastAt = at;
  }

  dirtySince(): number | null {
    return this.kept().dirtySince;
  }

  markDirty(at: number): void {
    const schedule = this.kept();
    if (schedule.dirtySince === null) {
      this.storage.kv.put(DIRTY_SINCE_KEY, at);
      schedule.dirtySince = at;
    }
    this.changeCount += 1;
  }

  changes(): number {
    return this.changeCount;
  }

  flushedAt(): number {
    return this.kept().flushedAt;
  }

  markFlushed(at: number, changes: number, saved: boolean): void {
    const schedule = this.kept();
    if (saved && this.changeCount === changes) {
      this.storage.kv.delete(DIRTY_SINCE_KEY);
      schedule.dirtySince = null;
    }
    this.storage.kv.put(FLUSHED_AT_KEY, at);
    schedule.flushedAt = at;
  }

  private kept(): Schedule {
    if (this.schedule !== null) return this.schedule;
    const schedule = {
      broadcastAt: this.storage.kv.get<number>(BROADCAST_AT_KEY) ?? null,
      dirtySince: this.storage.kv.get<number>(DIRTY_SINCE_KEY) ?? null,
      flushedAt: this.storage.kv.get<number>(FLUSHED_AT_KEY) ?? 0,
    };
    this.schedule = schedule;
    return schedule;
  }
}
