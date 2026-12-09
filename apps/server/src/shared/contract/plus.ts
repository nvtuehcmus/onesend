import { z } from "./zod";

export const GIB = 1024 ** 3;

export const PlusPrice = z.object({
  perDayVnd: z.number().int().nonnegative(),
  perGibDayVnd: z.number().int().nonnegative(),
  dayExponent: z.number().positive().max(1),
  roundVnd: z.number().int().positive(),
});
export type PlusPrice = z.infer<typeof PlusPrice>;

export function plusPrice(price: PlusPrice, days: number, storageBytes: number): number {
  const perDay = price.perDayVnd + price.perGibDayVnd * (storageBytes / GIB);
  return Math.ceil((perDay * days ** price.dayExponent) / price.roundVnd) * price.roundVnd;
}
