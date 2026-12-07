import { z } from "./zod";

/** Bytes in a GiB: the unit a key's space is chosen in. The app shows it as "GB". */
export const GIB = 1024 ** 3;

/**
 * How the price of a key follows what the buyer chooses. The numbers are the
 * server's settings. The web app computes the same price to show it while the
 * buyer chooses; the amount an order records is the server's own computation.
 */
export const PlusPrice = z.object({
  /** What one day costs, whatever the space, in dong. */
  perDayVnd: z.number().int().nonnegative(),
  /** What one GiB of space costs for one day, in dong. */
  perGibDayVnd: z.number().int().nonnegative(),
  /** Below 1, each further day costs a little less than the one before; 1 is a flat price per day. */
  dayExponent: z.number().positive().max(1),
  /** The price is rounded up to a multiple of this. */
  roundVnd: z.number().int().positive(),
});
export type PlusPrice = z.infer<typeof PlusPrice>;

/** The price of a key for `days` days and `storageBytes` of space, in dong. */
export function plusPrice(price: PlusPrice, days: number, storageBytes: number): number {
  const perDay = price.perDayVnd + price.perGibDayVnd * (storageBytes / GIB);
  return Math.ceil((perDay * days ** price.dayExponent) / price.roundVnd) * price.roundVnd;
}
