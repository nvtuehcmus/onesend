import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RETRY_DELAYS_MS, RetryTimers } from "../retry";

describe("trying stopped uploads again", () => {
  let fired: string[];
  let timers: RetryTimers;

  beforeEach(() => {
    vi.useFakeTimers();
    fired = [];
    timers = new RetryTimers(
      (key) => fired.push(key),
      RETRY_DELAYS_MS,
      () => Date.now(),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits 2, 5, 15 and 30 seconds, then a minute each time", () => {
    const waits: number[] = [];
    for (let stop = 0; stop < 7; stop++) waits.push(timers.schedule("a", false));
    expect(waits).toEqual([2_000, 5_000, 15_000, 30_000, 60_000, 60_000, 60_000]);
  });

  it("tries again when the wait is over, and not before", () => {
    timers.schedule("a", false);
    vi.advanceTimersByTime(1_999);
    expect(fired).toEqual([]);
    expect(timers.secondsLeft("a")).toBe(1);
    vi.advanceTimersByTime(1);
    expect(fired).toEqual(["a"]);
    expect(timers.secondsLeft("a")).toBeNull();
    expect(timers.size).toBe(0);
  });

  it("starts the count again after a try that sent something", () => {
    timers.schedule("a", false);
    timers.schedule("a", false);
    expect(timers.schedule("a", false)).toBe(15_000);
    expect(timers.schedule("a", true)).toBe(2_000);
    expect(timers.schedule("a", false)).toBe(5_000);
  });

  it("tries every waiting upload at once when woken", () => {
    timers.schedule("a", false);
    timers.schedule("b", false);
    timers.schedule("b", false);
    timers.wakeAll();
    expect(fired.sort()).toEqual(["a", "b"]);
    // The timers that were set are gone: nothing fires twice.
    vi.advanceTimersByTime(120_000);
    expect(fired).toHaveLength(2);
  });

  it("stops waiting on request, keeping the count, and forgets on finishing", () => {
    timers.schedule("a", false);
    timers.stop("a");
    vi.advanceTimersByTime(120_000);
    expect(fired).toEqual([]);
    expect(timers.schedule("a", false)).toBe(5_000);

    timers.forget("a");
    expect(timers.schedule("a", false)).toBe(2_000);
    timers.clear();
    vi.advanceTimersByTime(120_000);
    expect(fired).toEqual([]);
  });
});
