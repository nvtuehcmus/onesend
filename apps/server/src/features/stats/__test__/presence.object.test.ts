import { describe, expect, it } from "vitest";

import { BROADCAST_DELAY_MS, FLUSH_INTERVAL_MS, flushAt, nextWake } from "../presence.object";

describe("when the visit counter wakes", () => {
  const now = 1_800_000_000_000;

  it("has nothing to do with no broadcast waiting and nothing unsaved", () => {
    expect(nextWake({ broadcastAt: null, dirtySince: null, flushedAt: now })).toBeNull();
  });

  it("copies a change at once when the last copy is an interval old", () => {
    const due = { broadcastAt: null, dirtySince: now, flushedAt: now - FLUSH_INTERVAL_MS - 1 };
    expect(flushAt(due)).toBe(now);
    expect(nextWake(due)).toBe(now);
  });

  it("waits out the interval after the last copy", () => {
    const due = { broadcastAt: null, dirtySince: now, flushedAt: now - 1000 };
    expect(flushAt(due)).toBe(now - 1000 + FLUSH_INTERVAL_MS);
  });

  it("wakes for the earlier of a broadcast and a copy", () => {
    const broadcastAt = now + BROADCAST_DELAY_MS;
    expect(nextWake({ broadcastAt, dirtySince: null, flushedAt: now })).toBe(broadcastAt);
    expect(nextWake({ broadcastAt, dirtySince: now, flushedAt: now })).toBe(broadcastAt);
    expect(nextWake({ broadcastAt, dirtySince: now, flushedAt: 0 })).toBe(now);
  });
});
