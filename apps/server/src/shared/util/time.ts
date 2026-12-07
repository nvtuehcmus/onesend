/** Time helpers the layers share. Times are milliseconds since 1970-01-01 UTC. */

export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

/**
 * The UTC day `at` falls on, as days since 1970-01-01. Sessions without a key
 * share an upload allowance per such day (see `FreeUploads`).
 */
export function utcDay(at: number): number {
  return Math.floor(at / DAY_MS);
}

/** The moment `days` days before `now`. */
export function daysAgo(now: number, days: number): number {
  return now - days * DAY_MS;
}

/** The UTC day a moment falls on, written out: `"2026-12-01"`. Sponsor views are counted by it. */
export function viewDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}
