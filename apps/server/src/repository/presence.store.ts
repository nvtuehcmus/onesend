/**
 * Storage of the visit counter's object (PresenceObject): one row of totals
 * per counting day, and when they were last copied to the database. Totals
 * only: no address, no device, nothing that tells one visitor from another.
 *
 * Every write to that storage goes through this store, so the store keeps in
 * memory what the object reads on each visit and each broadcast: the current
 * day's browsers and peak, the browsers of all days, and what is still to do.
 * They are read from storage the first time they are needed after the object
 * wakes (hibernation clears its memory), and kept in step with every write
 * after that. A visit then reads nothing and writes its count.
 */

export interface DayTotals {
  /** A counting day, `"2026-12-04"` (see `countingDay`). */
  day: string;
  /** Pages opened: reloads count, reconnections do not. */
  views: number;
  /** Browsers counted on this day, each once. */
  visitors: number;
  /** Most pages open at the same time. */
  peak: number;
  /** When that was, or null before any page was open that day. */
  peakAt: number | null;
}

/** What the counter shows of one day, as kept in memory. */
interface ShownDay {
  day: string;
  visitors: number;
  peak: number;
}

/** What is still to do (see PresenceDue), as kept in memory. */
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
  /** The day last shown, or null until it is first read in this wake. */
  private shownDay: ShownDay | null = null;
  /** Browsers counted over all days, or null until first read in this wake. */
  private total: number | null = null;
  /** What is still to do, or null until first read in this wake. */
  private schedule: Schedule | null = null;
  /**
   * Changes to the totals in this wake. A copy compares it before and after,
   * within one run of the alarm, so it need not outlive the wake.
   */
  private changeCount = 0;

  constructor(private readonly storage: DurableObjectStorage) {
    storage.sql.exec(SCHEMA);
  }

  private get sql(): SqlStorage {
    return this.storage.sql;
  }

  /** Counts a page load on `day`, and the browser as one of the day's visitors when `visitor`. */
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
    // Numbers kept in memory take the browser now; numbers not read yet will include it.
    if (this.shownDay !== null && this.shownDay.day === day) this.shownDay.visitors += 1;
    if (this.total !== null) this.total += 1;
  }

  /** Records `online` pages open at `at` if no moment of `day` had as many. True when it is a new peak. */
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

  /** Browsers counted on `day`. */
  visitors(day: string): number {
    return this.shown(day).visitors;
  }

  /** Browsers counted over all days: one per browser per day. */
  totalVisitors(): number {
    if (this.total !== null) return this.total;
    const total =
      this.sql
        .exec<{ total: number }>("SELECT COALESCE(SUM(visitors), 0) AS total FROM days")
        .toArray()[0]?.total ?? 0;
    this.total = total;
    return total;
  }

  /** The totals of `day` and every later day, oldest first. */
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

  /** The browsers and peak of `day`, read from storage when this wake has not read that day yet. */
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

  // ── What is still to do (see PresenceDue) ─────────────────────────────────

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

  /** Notes a change to the totals at `at`. The first unsaved change dates the copy that is due. */
  markDirty(at: number): void {
    const schedule = this.kept();
    if (schedule.dirtySince === null) {
      this.storage.kv.put(DIRTY_SINCE_KEY, at);
      schedule.dirtySince = at;
    }
    this.changeCount += 1;
  }

  /** How many changes the totals have had in this wake. A copy compares it before and after, as changes may come in while it runs. */
  changes(): number {
    return this.changeCount;
  }

  flushedAt(): number {
    return this.kept().flushedAt;
  }

  /**
   * A copy that started after change number `changes` ended at `at`. If no
   * change came in meanwhile, nothing is left unsaved; otherwise the next copy,
   * one interval later, takes the rest. A failed copy is noted the same way
   * with `saved` false, so that it is tried again an interval later.
   */
  markFlushed(at: number, changes: number, saved: boolean): void {
    const schedule = this.kept();
    if (saved && this.changeCount === changes) {
      this.storage.kv.delete(DIRTY_SINCE_KEY);
      schedule.dirtySince = null;
    }
    this.storage.kv.put(FLUSHED_AT_KEY, at);
    schedule.flushedAt = at;
  }

  /** What is still to do, read from storage the first time this wake asks. */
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
