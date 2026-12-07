import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ActName } from "../acts";
import { ACTS } from "../acts";
import type { Message } from "../life";
import { DogLife } from "../life";
import { BITS, SAYS } from "../talk";

/** A page for the dog to live on: what it did, what it is saying, and whether it sleeps. */
function page() {
  const now = {
    did: [] as ActName[],
    said: [] as (string | null)[],
    asleep: false,
    busy: false,
    calm: false,
  };
  const dog = new DogLife({
    perform: (act, signal) => {
      now.did.push(act);
      return new Promise((resolve) => {
        const timer = setTimeout(resolve, ACTS[act].ms);
        signal.addEventListener("abort", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
    show: (messages: readonly Message[]) => {
      now.said = messages.map(({ text }) => text);
    },
    sleep: (asleep) => {
      now.asleep = asleep;
    },
    says: () => SAYS.vi,
    busy: () => now.busy,
    calm: () => now.calm,
  });
  return { dog, now };
}

/** Lets time pass with the visitor about. */
async function pass(dog: DogLife, ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= 1_000) {
    dog.stir();
    await vi.advanceTimersByTimeAsync(Math.min(1_000, left));
  }
}

describe("the dog's life", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("comes in with two lines of welcome, the first one typed", async () => {
    const { dog, now } = page();
    dog.start();
    expect(now.did).toEqual([]);
    await vi.advanceTimersByTimeAsync(1_300);
    expect(now.did).toEqual(["arrive"]);
    expect(now.said).toEqual([null]);

    await vi.advanceTimersByTimeAsync(700);
    const [first] = now.said;
    const welcome = SAYS.vi.arrive.find(([line]) => line === first);
    expect(welcome).toBeDefined();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(now.said.slice(0, 2)).toEqual(welcome);

    dog.end();
  });

  it("goes on with one trick after another, talking all the while, and never piles up more than three lines", async () => {
    const { dog, now } = page();
    dog.start();
    let most = 0;
    for (let second = 0; second < 120; second += 1) {
      await pass(dog, 1_000);
      most = Math.max(most, now.said.length);
    }
    const [first, ...tricks] = now.did;
    expect(first).toBe("arrive");
    expect(tricks.length).toBeGreaterThan(15);
    // All of its tricks before any comes again.
    expect(new Set(tricks.slice(0, BITS.length)).size).toBe(Math.min(tricks.length, BITS.length));
    expect(most).toBe(3);
    dog.end();
  });

  it("keeps more to itself where there is work to do, and stops where this is no time for it", async () => {
    const busy = page();
    busy.now.busy = true;
    busy.dog.start();
    await pass(busy.dog, 60_000);
    expect(busy.now.did).toEqual(["arrive"]);
    busy.dog.end();

    const eager = page();
    const calm = page();
    calm.now.calm = true;
    eager.dog.start();
    calm.dog.start();
    for (let second = 0; second < 60; second += 1) {
      calm.dog.stir();
      await pass(eager.dog, 1_000);
    }
    expect(calm.now.did.length).toBeGreaterThan(2);
    expect(calm.now.did.length).toBeLessThan(eager.now.did.length / 2);
    eager.dog.end();
    calm.dog.end();
  });

  it("falls asleep when nobody has stirred for a minute, and wakes with a start", async () => {
    const { dog, now } = page();
    dog.start();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(now.did.at(-1)).toBe("yawn");
    expect(now.asleep).toBe(true);
    const done = now.did.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(now.did.length).toBe(done);
    expect(now.said).toEqual([]);

    dog.stir();
    await vi.advanceTimersByTimeAsync(100);
    expect(now.asleep).toBe(false);
    expect(now.did.at(-1)).toBe("start");
    dog.end();
  });

  it("breaks off for what the visitor does", async () => {
    const { dog, now } = page();
    dog.start();
    await pass(dog, 2_000);
    void dog.play("drop");
    await pass(dog, 1_000);
    expect(now.did.at(-1)).toBe("cheer");
    expect(SAYS.vi.drop.map(([line]) => line)).toContain(now.said.at(-1));
    dog.end();
  });

  it("takes back what it said when told to be quiet, and says nothing more once it is over", async () => {
    const { dog, now } = page();
    dog.start();
    await pass(dog, 4_000);
    expect(now.said.length).toBeGreaterThan(0);
    dog.quiet();
    expect(now.said).toEqual([]);

    dog.end();
    const done = now.did.length;
    await pass(dog, 60_000);
    expect(now.did.length).toBe(done);
    expect(now.said).toEqual([]);
  });
});
