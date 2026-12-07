import { z } from "./zod";

/**
 * The visit counter under every page: how many onesend pages are open now,
 * how many browsers opened onesend today, and how many in all since counting
 * began. Totals only: nothing in them tells one visitor from another.
 */
export const LiveStats = z.object({
  online: z.number().int().nonnegative(),
  today: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type LiveStats = z.infer<typeof LiveStats>;

/**
 * Query flags a page sets when it opens the counter's stream, each as `=1`.
 * `view`: a page load, not a reconnection. `new`: this browser has not been
 * counted yet on the current counting day; it goes with `view` only, and the
 * counter ignores it alone. The browser remembers only the day it was last
 * counted, a date that is the same for everyone counted that day.
 */
export const STATS_VIEW_PARAM = "view";
export const STATS_NEW_PARAM = "new";

/**
 * Most of onesend's visitors are in Vietnam, so a counting day runs from
 * midnight there: UTC+7, which has no daylight saving time.
 */
const COUNTING_DAY_OFFSET_MS = 7 * 60 * 60 * 1000;

/** The counting day a moment (milliseconds since 1970-01-01 UTC) falls on, written out: `"2026-12-04"`. */
export function countingDay(at: number): string {
  return new Date(at + COUNTING_DAY_OFFSET_MS).toISOString().slice(0, 10);
}
