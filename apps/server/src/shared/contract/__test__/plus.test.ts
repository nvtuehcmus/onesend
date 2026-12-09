import { describe, expect, it } from "vitest";

import { GIB, plusPrice } from "../plus";

const PRICE = { perDayVnd: 10000, perGibDayVnd: 50, dayExponent: 0.8, roundVnd: 1000 };

describe("plusPrice", () => {
  it("charges a day of 100 GB at 15,000 dong", () => {
    expect(plusPrice(PRICE, 1, 100 * GIB)).toBe(15000);
  });

  it("rises with the days and with the space, each further day a little cheaper", () => {
    const week = plusPrice(PRICE, 7, 100 * GIB);
    expect(week).toBe(72000);
    expect(week).toBeLessThan(7 * 15000);
    for (let days = 1; days < 30; days++) {
      expect(plusPrice(PRICE, days + 1, 100 * GIB)).toBeGreaterThan(
        plusPrice(PRICE, days, 100 * GIB),
      );
    }
    expect(plusPrice(PRICE, 7, 500 * GIB)).toBe(167000);
    expect(plusPrice(PRICE, 7, 2048 * GIB)).toBeGreaterThan(plusPrice(PRICE, 7, 500 * GIB));
  });

  it("is a flat price per day with an exponent of 1, rounded up", () => {
    const flat = { perDayVnd: 9999, perGibDayVnd: 0, dayExponent: 1, roundVnd: 1000 };
    expect(plusPrice(flat, 3, 100 * GIB)).toBe(30000);
  });
});
