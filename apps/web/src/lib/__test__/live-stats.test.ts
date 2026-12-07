import { countingDay, STATS_NEW_PARAM, STATS_VIEW_PARAM } from "@onesend/shared/contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** A browser WebSocket the test drives by hand. */
class FakeSocket {
  static opened: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((message: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  readonly url: URL;
  closed = false;

  constructor(url: URL | string) {
    this.url = new URL(url);
    FakeSocket.opened.push(this);
  }

  send(): void {}

  close(): void {
    this.closed = true;
  }

  /** The counter answers: it has counted this connection. */
  hear(numbers: { online: number; today: number; total: number }): void {
    this.onopen?.();
    this.onmessage?.({ data: JSON.stringify(numbers) });
  }

  /** The connection drops. */
  drop(): void {
    this.onclose?.();
  }

  flags(): { view: boolean; fresh: boolean } {
    return {
      view: this.url.searchParams.get(STATS_VIEW_PARAM) === "1",
      fresh: this.url.searchParams.get(STATS_NEW_PARAM) === "1",
    };
  }
}

const storage = new Map<string, string>();

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeSocket.opened = [];
  storage.clear();
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("window", { location: { origin: "https://onesend.test" } });
  vi.stubGlobal("document", {
    visibilityState: "visible",
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the visit counter on a page", () => {
  it("counts the page load and a browser new today, and remembers only the day", async () => {
    const { currentLiveStats, subscribeLiveStats } = await import("../live-stats");
    const heard = vi.fn();
    subscribeLiveStats(heard);

    const [socket] = FakeSocket.opened;
    expect(socket!.url.href).toMatch(/^wss:\/\/onesend\.test\/api\/stats\/live\?/);
    expect(socket!.flags()).toEqual({ view: true, fresh: true });

    socket!.hear({ online: 3, today: 40, total: 900 });
    expect(heard).toHaveBeenCalledOnce();
    expect(currentLiveStats()).toEqual({ online: 3, today: 40, total: 900 });
    expect([...storage.values()]).toEqual([countingDay(Date.now())]);
  });

  it("counts nothing again when it reconnects after a drop", async () => {
    const { subscribeLiveStats } = await import("../live-stats");
    subscribeLiveStats(() => {});
    FakeSocket.opened[0]!.hear({ online: 1, today: 1, total: 1 });

    FakeSocket.opened[0]!.drop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeSocket.opened).toHaveLength(2);
    expect(FakeSocket.opened[1]!.flags()).toEqual({ view: false, fresh: false });
  });

  it("counts nothing new when a page left open reconnects on a later day", async () => {
    // 23:59 in Vietnam, near the end of a counting day.
    const evening = Date.UTC(2026, 11, 4, 16, 59);
    vi.setSystemTime(evening);
    const { subscribeLiveStats } = await import("../live-stats");
    subscribeLiveStats(() => {});
    FakeSocket.opened[0]!.hear({ online: 1, today: 1, total: 1 });

    // Past midnight the connection drops and comes back: the same page, not a new load.
    vi.setSystemTime(evening + 2 * 60_000);
    expect(countingDay(Date.now())).not.toBe(countingDay(evening));
    FakeSocket.opened[0]!.drop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeSocket.opened[1]!.flags()).toEqual({ view: false, fresh: false });
  });

  it("counts a browser whose storage is blocked once per page load, not per connection", async () => {
    const blocked = () => {
      throw new Error("storage is blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    const { subscribeLiveStats } = await import("../live-stats");
    subscribeLiveStats(() => {});
    expect(FakeSocket.opened[0]!.flags()).toEqual({ view: true, fresh: true });
    FakeSocket.opened[0]!.hear({ online: 1, today: 1, total: 1 });

    FakeSocket.opened[0]!.drop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeSocket.opened[1]!.flags()).toEqual({ view: false, fresh: false });
  });

  it("sends the flags again if the counter never answered", async () => {
    const { subscribeLiveStats } = await import("../live-stats");
    subscribeLiveStats(() => {});

    FakeSocket.opened[0]!.drop();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(FakeSocket.opened[1]!.flags()).toEqual({ view: true, fresh: true });
  });

  it("counts only the page load for a browser already counted today", async () => {
    storage.set("onesend.countedDay", countingDay(Date.now()));
    const { subscribeLiveStats } = await import("../live-stats");
    subscribeLiveStats(() => {});

    expect(FakeSocket.opened[0]!.flags()).toEqual({ view: true, fresh: false });
  });

  it("keeps the connection when a component remounts at once", async () => {
    const { subscribeLiveStats } = await import("../live-stats");
    const leave = subscribeLiveStats(() => {});
    leave();
    subscribeLiveStats(() => {});
    await vi.advanceTimersByTimeAsync(5_000);

    expect(FakeSocket.opened).toHaveLength(1);
    expect(FakeSocket.opened[0]!.closed).toBe(false);
  });
});
