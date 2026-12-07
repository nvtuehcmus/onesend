import {
  countingDay,
  LiveStats,
  routes,
  STATS_NEW_PARAM,
  STATS_VIEW_PARAM,
} from "@onesend/shared/contract";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

import { MAX_STREAMS_PER_NETWORK, PRESENCE_NAME } from "../../src/service/presence.policy";
import { errorCode } from "../helpers";

const ORIGIN = "https://onesend.test";

interface Options {
  /** A page load (`STATS_VIEW_PARAM`). */
  view?: boolean;
  /** A browser not yet counted today (`STATS_NEW_PARAM`). */
  fresh?: boolean;
  /** The caller's address; each test uses its own network. */
  ip?: string;
  origin?: string;
}

/** One page's connection to the counter, with a queue of the numbers it heard. */
interface Counter {
  /** What the page heard on connecting. */
  first: LiveStats;
  /** The next numbers that pass `test`; earlier ones are dropped. Rejects after `ms`. */
  next: (test?: (stats: LiveStats) => boolean, ms?: number) => Promise<LiveStats>;
  close: () => void;
}

const opened: Counter[] = [];
const presence = () => env.PRESENCE.getByName(PRESENCE_NAME);

function connect(options: Options = {}): Promise<Response> {
  const url = new URL(`${ORIGIN}${routes.statsLive()}`);
  if (options.view) url.searchParams.set(STATS_VIEW_PARAM, "1");
  if (options.fresh) url.searchParams.set(STATS_NEW_PARAM, "1");
  const headers = new Headers({
    upgrade: "websocket",
    "cf-connecting-ip": options.ip ?? "198.51.100.1",
  });
  if (options.origin) headers.set("origin", options.origin);
  return exports.default.fetch(new Request(url, { headers }));
}

async function openCounter(options: Options = {}): Promise<Counter> {
  const response = await connect(options);
  if (response.status !== 101) throw new Error(`the counter did not open: ${response.status}`);
  const socket = response.webSocket!;
  socket.accept();
  const queue: LiveStats[] = [];
  let wake: (() => void) | null = null;
  socket.addEventListener("message", (message) => {
    if (typeof message.data !== "string" || message.data === "pong") return;
    queue.push(LiveStats.parse(JSON.parse(message.data)));
    wake?.();
  });
  const next = async (test: (stats: LiveStats) => boolean = () => true, ms = 2000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const index = queue.findIndex(test);
      if (index >= 0) return queue.splice(0, index + 1).at(-1)!;
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("no matching numbers arrived");
      await new Promise<void>((resolve) => {
        wake = resolve;
        setTimeout(resolve, left);
      });
      wake = null;
    }
  };
  const counter = { first: await next(), next, close: () => socket.close(1000, "page closed") };
  opened.push(counter);
  return counter;
}

/** Pages the object counts as open right now. */
function openPages(): Promise<number> {
  return runInDurableObject(
    presence(),
    (_, state) =>
      state.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN).length,
  );
}

async function until(check: () => Promise<boolean>, ms = 2000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("the condition did not come true in time");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** Runs the object's alarm now: the broadcast and the copy that wait for it. */
async function settle(): Promise<void> {
  await runDurableObjectAlarm(presence());
}

// Each test closes the pages it opened, so the next one starts with none.
afterEach(async () => {
  for (const counter of opened.splice(0)) counter.close();
  await until(async () => (await openPages()) === 0);
  await settle();
});

describe("the visit counter", () => {
  it("counts a page load and a new browser, and tells the page at once", async () => {
    const before = (await openCounter({ ip: "198.51.100.10" })).first;
    const page = await openCounter({ view: true, fresh: true, ip: "198.51.100.10" });

    expect(page.first).toEqual({
      online: before.online + 1,
      today: before.today + 1,
      total: before.total + 1,
    });
  });

  it("counts nothing for a reconnection or for a browser already counted today", async () => {
    const before = (await openCounter({ ip: "198.51.100.11" })).first;
    // A page load from a browser counted earlier today: a view, not a visitor.
    const again = await openCounter({ view: true, ip: "198.51.100.11" });
    // The same page after a dropped connection: neither.
    const reconnected = await openCounter({ ip: "198.51.100.11" });
    // A reconnection that still says `new`, from a page open since an earlier
    // day or one whose storage is blocked: a browser counts only with a page load.
    const stale = await openCounter({ fresh: true, ip: "198.51.100.11" });

    expect(again.first).toMatchObject({ today: before.today, total: before.total });
    expect(reconnected.first).toMatchObject({ today: before.today, total: before.total });
    expect(stale.first).toMatchObject({ today: before.today, total: before.total });
  });

  it("reads its numbers back from storage after leaving memory", async () => {
    const before = await openCounter({ view: true, fresh: true, ip: "198.51.100.19" });
    // Idle, the object hibernates: its memory goes and its pages stay connected.
    await evictDurableObject(presence());
    const after = await openCounter({ view: true, fresh: true, ip: "198.51.100.19" });

    expect(after.first).toEqual({
      online: before.first.online + 1,
      today: before.first.today + 1,
      total: before.first.total + 1,
    });
  });

  it("tells every open page when pages open and close, in one message each", async () => {
    const watcher = await openCounter({ ip: "198.51.100.12" });
    const base = watcher.first.online;

    const arriving = await openCounter({ ip: "198.51.100.13" });
    await openCounter({ ip: "198.51.100.14" });
    await settle();
    expect((await watcher.next()).online).toBe(base + 2);

    arriving.close();
    await until(async () => (await openPages()) === base + 1);
    await settle();
    expect((await watcher.next()).online).toBe(base + 1);
  });

  it("lets one network hold a limited number of pages open", async () => {
    const ip = "198.51.100.15";
    for (let i = 0; i < MAX_STREAMS_PER_NETWORK; i++) await openCounter({ ip });

    const refused = await connect({ ip });
    expect(refused.status).toBe(429);
    // Another network is not affected.
    await expect(openCounter({ ip: "198.51.100.16" })).resolves.toBeDefined();
  });

  it("copies the day's totals to the database for npm run stats", async () => {
    // The copy waits a minute after the previous one; start this test without
    // one. The object reads that once per wake, so it is woken afresh.
    await runInDurableObject(presence(), (_, state) => state.storage.kv.put("flushedAt", 0));
    await evictDurableObject(presence());
    await openCounter({ view: true, fresh: true, ip: "198.51.100.17" });
    await openCounter({ view: true, ip: "198.51.100.17" });
    const live = await openCounter({ ip: "198.51.100.17" });
    await settle();

    const row = await env.DB.prepare(
      "SELECT views, visitors, peak_online, peak_at FROM visit_days WHERE day = ?",
    )
      .bind(countingDay(Date.now()))
      .first<{ views: number; visitors: number; peak_online: number; peak_at: number }>();
    expect(row).not.toBeNull();
    expect(row!.visitors).toBe(live.first.today);
    expect(row!.views).toBeGreaterThanOrEqual(2);
    expect(row!.peak_online).toBeGreaterThanOrEqual(3);
    expect(row!.peak_at).toBeLessThanOrEqual(Date.now());
  });

  it("refuses a stream that a page of another site opens", async () => {
    const foreign = await connect({ ip: "198.51.100.18", origin: "https://example.com" });
    expect(foreign.status).toBe(400);
    expect(await errorCode(foreign)).toBe("BAD_REQUEST");

    await expect(openCounter({ ip: "198.51.100.18", origin: ORIGIN })).resolves.toBeDefined();
  });

  it("answers a plain request with 426", async () => {
    const response = await exports.default.fetch(new Request(`${ORIGIN}${routes.statsLive()}`));
    expect(response.status).toBe(426);
  });
});
