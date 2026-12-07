import type { LiveStats as Stats } from "@onesend/shared/contract";
import {
  countingDay,
  LiveStats,
  routes,
  STATS_NEW_PARAM,
  STATS_VIEW_PARAM,
} from "@onesend/shared/contract";
import { useSyncExternalStore } from "react";

/**
 * The visit counter under every page (docs/ARCHITECTURE.md, "Visit counter").
 *
 * An open page holds one WebSocket to the counter: that is what "online"
 * counts. The page's first connection also counts the page load and, if this
 * browser was not counted yet on the current counting day, counts it as one
 * of the day's visitors. The browser remembers only the day it was last
 * counted, a date that is the same for everyone counted that day. Later
 * connections of the page count nothing: a page left open past midnight
 * counts toward the new day only when it is loaded again.
 *
 * A page hidden for `HIDDEN_CLOSE_MS` lets its connection go, so that a tab
 * left in the background stops counting as online, and takes it back when it
 * is shown again. Shown again, it is not a new page load.
 */

const PING_MS = 25_000;
const MAX_BACKOFF_MS = 30_000;
const HIDDEN_CLOSE_MS = 5 * 60_000;
const COUNTED_DAY_KEY = "onesend.countedDay";

let stats: Stats | null = null;
const listeners = new Set<() => void>();

let socket: WebSocket | null = null;
let running = false;
let viewCounted = false;
let attempt = 0;
let pingTimer: ReturnType<typeof setInterval> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let hiddenTimer: ReturnType<typeof setTimeout> | undefined;
let stopTimer: ReturnType<typeof setTimeout> | undefined;

function countedDay(): string | null {
  try {
    return localStorage.getItem(COUNTED_DAY_KEY);
  } catch {
    // Storage is blocked: the browser is counted on each page load.
    return null;
  }
}

function rememberCounted(day: string): void {
  try {
    localStorage.setItem(COUNTED_DAY_KEY, day);
  } catch {
    // As above.
  }
}

function hidden(): boolean {
  return document.visibilityState === "hidden";
}

function connect(): void {
  clearTimeout(retryTimer);
  if (!running || socket || hidden()) return;
  const today = countingDay(Date.now());
  // Only the page load can count the browser: a later connection of the same
  // page says nothing new, even past midnight or with storage blocked.
  const fresh = !viewCounted && countedDay() !== today;
  const url = new URL(routes.statsLive(), window.location.origin);
  url.protocol = url.protocol.replace("http", "ws");
  if (!viewCounted) url.searchParams.set(STATS_VIEW_PARAM, "1");
  if (fresh) url.searchParams.set(STATS_NEW_PARAM, "1");

  const current = new WebSocket(url);
  socket = current;
  current.onopen = () => {
    pingTimer = setInterval(() => current.send("ping"), PING_MS);
  };
  current.onmessage = (message) => {
    if (typeof message.data !== "string" || message.data === "pong") return;
    let parsed;
    try {
      parsed = LiveStats.safeParse(JSON.parse(message.data));
    } catch {
      return;
    }
    if (!parsed.success) return;
    // The counter has counted this connection's flags by the time it speaks.
    viewCounted = true;
    if (fresh) rememberCounted(today);
    attempt = 0;
    stats = parsed.data;
    for (const listener of listeners) listener();
  };
  current.onclose = () => {
    clearInterval(pingTimer);
    if (socket !== current) return;
    socket = null;
    // A hidden page reconnects when it is shown again (see `onVisibility`).
    if (!running || hidden()) return;
    attempt += 1;
    retryTimer = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt));
  };
}

/** Lets the connection go, on purpose: no reconnection follows. */
function disconnect(): void {
  clearTimeout(retryTimer);
  clearInterval(pingTimer);
  const current = socket;
  socket = null;
  current?.close(1000, "page hidden or closed");
}

function onVisibility(): void {
  clearTimeout(hiddenTimer);
  if (hidden()) {
    hiddenTimer = setTimeout(disconnect, HIDDEN_CLOSE_MS);
    return;
  }
  attempt = 0;
  connect();
}

function start(): void {
  clearTimeout(stopTimer);
  if (running) return;
  running = true;
  document.addEventListener("visibilitychange", onVisibility);
  connect();
}

function stop(): void {
  running = false;
  document.removeEventListener("visibilitychange", onVisibility);
  clearTimeout(hiddenTimer);
  disconnect();
}

/**
 * Calls `listener` whenever new numbers arrive. The first listener opens the
 * connection; it closes a moment after the last one leaves, so that a
 * component that remounts at once (React does this on purpose in development)
 * keeps it, and the page load is not counted twice.
 */
export function subscribeLiveStats(listener: () => void): () => void {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopTimer = setTimeout(stop, 1000);
  };
}

/** The numbers last heard, or null before any has arrived. */
export function currentLiveStats(): Stats | null {
  return stats;
}

/** The counter's numbers, or null until they first arrive. */
export function useLiveStats(): Stats | null {
  return useSyncExternalStore(
    subscribeLiveStats,
    currentLiveStats,
    // Rendered at build time, and hydrated, before any number has arrived.
    () => null,
  );
}
