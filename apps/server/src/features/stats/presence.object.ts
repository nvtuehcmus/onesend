import { DurableObject } from "cloudflare:workers";

import { database } from "../../modules/database";
import type { LiveStats } from "../../shared/contract";
import { countingDay, STATS_NEW_PARAM, STATS_VIEW_PARAM } from "../../shared/contract";
import { errorMessage, log } from "../../shared/log";
import { answerClose, sendQuietly } from "../../shared/util/socket";
import { MINUTE_MS } from "../../shared/util/time";
import { PresenceStore } from "./presence.store";
import { VisitRepository } from "./visit.repository";

export const PRESENCE_NAME = "onesend";

export const NETWORK_HEADER = "x-onesend-network";

export const MAX_STREAMS_PER_NETWORK = 20;

export const BROADCAST_DELAY_MS = 5_000;

export const FLUSH_INTERVAL_MS = MINUTE_MS;

interface PresenceDue {
  broadcastAt: number | null;
  dirtySince: number | null;
  flushedAt: number;
}

export function flushAt(due: PresenceDue): number | null {
  if (due.dirtySince === null) return null;
  return Math.max(due.dirtySince, due.flushedAt + FLUSH_INTERVAL_MS);
}

export function nextWake(due: PresenceDue): number | null {
  const flush = flushAt(due);
  if (due.broadcastAt === null) return flush;
  if (flush === null) return due.broadcastAt;
  return Math.min(due.broadcastAt, flush);
}

export class PresenceObject extends DurableObject<Env> {
  private readonly store: PresenceStore;
  private readonly visits: VisitRepository;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new PresenceStore(ctx.storage);
    this.visits = new VisitRepository(database(env));
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response(null, { status: 426 });
    }
    const network = request.headers.get(NETWORK_HEADER) ?? "unknown";
    if (this.ctx.getWebSockets(network).length >= MAX_STREAMS_PER_NETWORK) {
      return new Response(null, { status: 429 });
    }

    const now = Date.now();
    const day = countingDay(now);
    const flags = new URL(request.url).searchParams;
    const view = flags.get(STATS_VIEW_PARAM) === "1";
    const visitor = view && flags.get(STATS_NEW_PARAM) === "1";
    if (view || visitor) {
      this.store.count(day, view, visitor);
      this.store.markDirty(now);
    }

    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [network]);
    const online = this.openSockets().length;
    if (this.store.notePeak(day, online, now)) this.store.markDirty(now);
    sendQuietly(pair[1], JSON.stringify(this.stats(day, online)));
    await this.wake(now, true);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override async webSocketClose(socket: WebSocket, code: number, reason: string): Promise<void> {
    answerClose(socket, code, reason);
    await this.wake(Date.now(), true);
  }

  override async webSocketError(): Promise<void> {
    await this.wake(Date.now(), true);
  }

  override async alarm(): Promise<void> {
    const now = Date.now();
    if (this.store.broadcastAt() !== null) {
      this.store.setBroadcastAt(null);
      this.broadcast(now);
    }
    const copyAt = flushAt(this.due());
    if (copyAt !== null && copyAt <= now) await this.flush(now);
    await this.wake(Date.now(), false);
  }

  private openSockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN);
  }

  private stats(day: string, online: number): LiveStats {
    return { online, today: this.store.visitors(day), total: this.store.totalVisitors() };
  }

  private due(): PresenceDue {
    return {
      broadcastAt: this.store.broadcastAt(),
      dirtySince: this.store.dirtySince(),
      flushedAt: this.store.flushedAt(),
    };
  }

  private broadcast(now: number): void {
    const sockets = this.openSockets();
    const day = countingDay(now);
    if (this.store.notePeak(day, sockets.length, now)) this.store.markDirty(now);
    const message = JSON.stringify(this.stats(day, sockets.length));
    for (const socket of sockets) sendQuietly(socket, message);
  }

  private async flush(now: number): Promise<void> {
    const since = this.store.dirtySince();
    if (since === null) return;
    const changes = this.store.changes();
    let saved = true;
    try {
      await this.visits.save(this.store.daysFrom(countingDay(since)));
    } catch (error) {
      saved = false;
      log.warn("presence.flush_failed", { error: errorMessage(error) });
    }
    this.store.markFlushed(now, changes, saved);
  }

  private async wake(now: number, announce: boolean): Promise<void> {
    if (announce && this.store.broadcastAt() === null) {
      this.store.setBroadcastAt(now + BROADCAST_DELAY_MS);
    }
    const next = nextWake(this.due());
    if (next === null) return;
    const set = await this.ctx.storage.getAlarm();
    if (set === null || set > next) await this.ctx.storage.setAlarm(next);
  }
}
