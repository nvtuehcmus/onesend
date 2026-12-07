import { describe, expect, it } from "vitest";

import { DAY_MS, daysAgo, utcDay, viewDay } from "../time";

describe("time helpers", () => {
  it("count UTC days since 1970", () => {
    expect(utcDay(0)).toBe(0);
    expect(utcDay(DAY_MS - 1)).toBe(0);
    expect(utcDay(Date.UTC(2026, 11, 4))).toBe(Date.UTC(2026, 11, 4) / DAY_MS);
  });

  it("compute retention cut-offs in days", () => {
    expect(daysAgo(100 * DAY_MS, 30)).toBe(70 * DAY_MS);
  });

  it("write the UTC date a sponsor view is counted on", () => {
    expect(viewDay(Date.UTC(2026, 11, 1, 0, 0, 0))).toBe("2026-12-01");
    expect(viewDay(Date.UTC(2026, 11, 1, 23, 59, 59, 999))).toBe("2026-12-01");
    // Seven in the morning in Vietnam is still the previous day in UTC.
    expect(viewDay(Date.parse("2026-12-02T06:59:59+07:00"))).toBe("2026-12-01");
  });
});
