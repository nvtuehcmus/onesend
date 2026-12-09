import type { LiveStats as Stats } from "@onesend/server/contract";
import {
  countingDay,
  LiveStats,
  routes,
  STATS_NEW_PARAM,
  STATS_VIEW_PARAM,
} from "@onesend/server/contract";
import { useSyncExternalStore } from "react";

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
    return null;
  }
}

function rememberCounted(day: string): void {
  try {
    localStorage.setItem(COUNTED_DAY_KEY, day);
  } catch {}
}

function hidden(): boolean {
  return document.visibilityState === "hidden";
}

function connect(): void {
  clearTimeout(retryTimer);
  if (!running || socket || hidden()) return;
  const today = countingDay(Date.now());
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
    if (!running || hidden()) return;
    attempt += 1;
    retryTimer = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 1000 * 2 ** attempt));
  };
}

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

export function subscribeLiveStats(listener: () => void): () => void {
  listeners.add(listener);
  start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stopTimer = setTimeout(stop, 1000);
  };
}

export function currentLiveStats(): Stats | null {
  return stats;
}

export function useLiveStats(): Stats | null {
  return useSyncExternalStore(subscribeLiveStats, currentLiveStats, () => null);
}
