import { describe, expect, it } from "vitest";

import { BITS, dealer, SAYS } from "../talk";

describe("what the dog says", () => {
  it.each(Object.entries(SAYS))(
    "goes with every trick it does of its own accord: %s",
    (_, says) => {
      for (const bit of BITS) expect(says[bit].length, bit).toBeGreaterThan(0);
    },
  );

  it.each(Object.entries(SAYS))("fits in a bubble: %s", (_, says) => {
    for (const line of Object.values(says).flat(2)) {
      expect(line!.length, line).toBeGreaterThan(0);
      expect(line!.length, line).toBeLessThanOrEqual(46);
    }
  });

  it('calls the visitor "ní" only once they have talked', () => {
    for (const [topic, lines] of Object.entries(SAYS.vi)) {
      if (topic === "close") continue;
      for (const line of lines.flat()) expect(line).not.toMatch(/(^|\P{L})ní(\P{L}|$)/iu);
    }
  });
});

describe("the dealer", () => {
  it("deals every card before any comes again, and never one twice in a row", () => {
    const next = dealer(["a", "b", "c"]);
    let last = "";
    for (let round = 0; round < 50; round += 1) {
      const dealt = [next(), next(), next()];
      expect([...dealt].sort()).toEqual(["a", "b", "c"]);
      expect(dealt[0]).not.toBe(last);
      last = dealt[2]!;
    }
  });

  it("deals a lone card over and over", () => {
    const next = dealer(["a"]);
    expect([next(), next()]).toEqual(["a", "a"]);
  });
});
