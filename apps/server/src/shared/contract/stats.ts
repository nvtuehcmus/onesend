import { z } from "./zod";

export const LiveStats = z.object({
  online: z.number().int().nonnegative(),
  today: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type LiveStats = z.infer<typeof LiveStats>;

export const STATS_VIEW_PARAM = "view";
export const STATS_NEW_PARAM = "new";

const COUNTING_DAY_OFFSET_MS = 7 * 60 * 60 * 1000;

export function countingDay(at: number): string {
  return new Date(at + COUNTING_DAY_OFFSET_MS).toISOString().slice(0, 10);
}
