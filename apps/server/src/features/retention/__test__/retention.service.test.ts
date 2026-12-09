import { describe, expect, it } from "vitest";

import { areAllOlderThan } from "../purge.service";
import { isBreakerTripped, orphansAmong } from "../retention.service";

describe("orphan sweep rules", () => {
  it("call a session id an orphan only when no live session claims it", () => {
    expect(orphansAmong(["a", "b", "c"], new Set(["b"]))).toEqual(["a", "c"]);
    expect(orphansAmong(["a"], new Set(["a"]))).toEqual([]);
    expect(orphansAmong([], new Set())).toEqual([]);
  });

  it("trip the breaker above the limit, not at it", () => {
    expect(isBreakerTripped(15, 15)).toBe(false);
    expect(isBreakerTripped(16, 15)).toBe(true);
    expect(isBreakerTripped(0, 15)).toBe(false);
  });

  it("allow deletion only when every blob is older than the grace period", () => {
    const now = 10_000_000;
    const hour = 3600;
    expect(areAllOlderThan([{ uploadedAt: now - 3_600_000 }], now, hour)).toBe(true);
    expect(areAllOlderThan([{ uploadedAt: now - 3_599_999 }], now, hour)).toBe(false);
    expect(
      areAllOlderThan([{ uploadedAt: now - 9_000_000 }, { uploadedAt: now - 1000 }], now, hour),
    ).toBe(false);
  });
});
