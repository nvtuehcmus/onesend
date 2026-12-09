import { describe, expect, it } from "vitest";

import { countingDay, LiveStats } from "../stats";

describe("the counting day", () => {
  it("runs from midnight to midnight in Vietnam (UTC+7)", () => {
    expect(countingDay(Date.parse("2026-12-03T16:59:59.999Z"))).toBe("2026-12-03");
    expect(countingDay(Date.parse("2026-12-03T17:00:00.000Z"))).toBe("2026-12-04");
    expect(countingDay(Date.parse("2026-12-31T23:30:00.000Z"))).toBe("2027-01-01");
  });
});

describe("the counter's numbers", () => {
  it("are whole counts, never negative", () => {
    expect(LiveStats.safeParse({ online: 3, today: 120, total: 4500 }).success).toBe(true);
    expect(LiveStats.safeParse({ online: -1, today: 0, total: 0 }).success).toBe(false);
    expect(LiveStats.safeParse({ online: 1.5, today: 0, total: 0 }).success).toBe(false);
    expect(LiveStats.safeParse({ online: 1, today: 0 }).success).toBe(false);
  });
});
