export const MINUTE_MS = 60 * 1000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export function utcDay(at: number): number {
  return Math.floor(at / DAY_MS);
}

export function daysAgo(now: number, days: number): number {
  return now - days * DAY_MS;
}

export function viewDay(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}
