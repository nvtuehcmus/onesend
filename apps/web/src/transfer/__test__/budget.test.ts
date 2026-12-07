import { DEFAULT_CHUNK_SIZE } from "@onesend/shared/protocol";
import { describe, expect, it } from "vitest";

import { chunkMemory, chunksAtOnce, deviceBudget, MemoryBudget } from "../budget";

const MiB = 1024 * 1024;

/** Lets every settled promise run its callbacks. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a device's memory budget", () => {
  it("follows the memory the browser tells, less of it on a phone", () => {
    expect(deviceBudget({ memoryGiB: 8, mobile: false })).toBe(256 * MiB);
    expect(deviceBudget({ memoryGiB: 4, mobile: false })).toBe(128 * MiB);
    expect(deviceBudget({ memoryGiB: 2, mobile: false })).toBe(64 * MiB);
    expect(deviceBudget({ memoryGiB: 8, mobile: true })).toBe(192 * MiB);
    expect(deviceBudget({ memoryGiB: 4, mobile: true })).toBe(96 * MiB);
    expect(deviceBudget({ memoryGiB: 2, mobile: true })).toBe(48 * MiB);
  });

  it("counts a device that does not tell its memory as a modest one", () => {
    // Safari or Firefox on a computer, then on a phone.
    expect(deviceBudget({})).toBe(128 * MiB);
    expect(deviceBudget({ memoryGiB: null, mobile: true })).toBe(48 * MiB);
    expect(deviceBudget({ memoryGiB: 0, mobile: false })).toBe(deviceBudget({}));
  });

  it("stays between 32 and 256 MiB", () => {
    expect(deviceBudget({ memoryGiB: 0.25, mobile: true })).toBe(32 * MiB);
    expect(deviceBudget({ memoryGiB: 32, mobile: false })).toBe(256 * MiB);
  });
});

describe("chunks moved at once by one transfer", () => {
  it("are as many as the budget holds, within the caller's limit", () => {
    const strong = new MemoryBudget(deviceBudget({ memoryGiB: 8 }));
    expect(chunksAtOnce(strong, DEFAULT_CHUNK_SIZE, 6)).toBe(6);
    expect(chunksAtOnce(strong, DEFAULT_CHUNK_SIZE, 4)).toBe(4);

    // A weak phone moves fewer 8 MiB chunks at once than the 6 a computer does.
    const weak = new MemoryBudget(deviceBudget({ memoryGiB: 2, mobile: true }));
    expect(chunksAtOnce(weak, DEFAULT_CHUNK_SIZE, 6)).toBe(3);
    expect(
      chunksAtOnce(new MemoryBudget(deviceBudget({ memoryGiB: 1 })), DEFAULT_CHUNK_SIZE, 6),
    ).toBe(2);
    // Another client's 32 MiB chunks do not fit twice: one at a time.
    expect(chunksAtOnce(weak, 32 * MiB, 4)).toBe(1);
    // Without a budget, only the caller's limit counts.
    expect(chunksAtOnce(undefined, 64 * MiB, 4)).toBe(4);
  });

  it("leave every device room for at least two chunks of 8 MiB", () => {
    for (const memoryGiB of [null, 0.25, 0.5, 1, 2, 4, 8, 32]) {
      for (const mobile of [false, true]) {
        const budget = new MemoryBudget(deviceBudget({ memoryGiB, mobile }));
        expect(budget.slots(chunkMemory(DEFAULT_CHUNK_SIZE))).toBeGreaterThanOrEqual(2);
      }
    }
  });
});

describe("a memory budget", () => {
  it("holds what fits and makes the rest wait for room", async () => {
    const budget = new MemoryBudget(100);
    const first = await budget.acquire(60);
    let second: (() => void) | null = null;
    void budget.acquire(60).then((release) => (second = release));
    await flush();
    expect(second).toBeNull();
    expect(budget.used).toBe(60);

    first();
    await flush();
    expect(second).not.toBeNull();
    expect(budget.used).toBe(60);
    second!();
    expect(budget.used).toBe(0);
  });

  it("serves in the order asked: a small request does not overtake a large one", async () => {
    const budget = new MemoryBudget(100);
    const first = await budget.acquire(50);
    const order: string[] = [];
    const large = budget.acquire(80).then((release) => (order.push("large"), release));
    const small = budget.acquire(10).then((release) => (order.push("small"), release));
    await flush();
    // The small one would fit beside the first, but the large one asked before it.
    expect(order).toEqual([]);

    first();
    (await large)();
    (await small)();
    expect(order).toEqual(["large", "small"]);
    expect(budget.used).toBe(0);
  });

  it("lets a request larger than the whole budget through, alone", async () => {
    const budget = new MemoryBudget(100);
    const huge = await budget.acquire(250);
    expect(budget.used).toBe(250);
    let next: (() => void) | null = null;
    void budget.acquire(1).then((release) => (next = release));
    await flush();
    expect(next).toBeNull();
    huge();
    await flush();
    expect(next).not.toBeNull();
  });

  it("gives room back only once, however often the release is called", async () => {
    const budget = new MemoryBudget(100);
    const one = await budget.acquire(40);
    const two = await budget.acquire(40);
    one();
    one();
    expect(budget.used).toBe(40);
    two();
    expect(budget.used).toBe(0);
  });

  it("drops a request whose transfer is cancelled, and lets the next one in", async () => {
    const budget = new MemoryBudget(100);
    const first = await budget.acquire(70);
    const cancel = new AbortController();
    const cancelled = budget.acquire(70, cancel.signal);
    let after: (() => void) | null = null;
    void budget.acquire(20).then((release) => (after = release));
    await flush();
    expect(after).toBeNull();

    cancel.abort();
    await expect(cancelled).rejects.toMatchObject({ code: "aborted" });
    await flush();
    // The cancelled request no longer blocks the one behind it.
    expect(after).not.toBeNull();
    expect(budget.used).toBe(90);

    first();
    after!();
    expect(budget.used).toBe(0);
    await expect(budget.acquire(1, cancel.signal)).rejects.toMatchObject({ code: "aborted" });
  });

  it("counts how many requests of a size fit at once, at least one", () => {
    const budget = new MemoryBudget(256 * MiB);
    expect(budget.slots(chunkMemory(32 * MiB))).toBe(4);
    expect(budget.slots(chunkMemory(8 * MiB))).toBe(16);
    expect(new MemoryBudget(48 * MiB).slots(chunkMemory(32 * MiB))).toBe(1);
    expect(() => new MemoryBudget(0)).toThrow(RangeError);
  });
});
