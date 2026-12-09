import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { paced } from "../pace";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a paced task", () => {
  it("runs at once, and once for all the calls of the next moment", () => {
    const task = vi.fn();
    const { call } = paced(task, 400);
    call();
    expect(task).toHaveBeenCalledTimes(1);
    for (let count = 0; count < 10; count++) call();
    vi.advanceTimersByTime(399);
    expect(task).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(task).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(4000);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("keeps to the pace while calls go on", () => {
    const task = vi.fn();
    const { call } = paced(task, 400);
    for (let ms = 0; ms < 2000; ms += 50) {
      call();
      vi.advanceTimersByTime(50);
    }
    vi.advanceTimersByTime(400);
    expect(task).toHaveBeenCalledTimes(6);
    call();
    expect(task).toHaveBeenCalledTimes(7);
  });

  it("stops", () => {
    const task = vi.fn();
    const { call, stop } = paced(task, 400);
    call();
    call();
    stop();
    vi.advanceTimersByTime(1000);
    expect(task).toHaveBeenCalledTimes(1);
  });
});
