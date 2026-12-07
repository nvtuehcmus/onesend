import type { LiveStats } from "@onesend/shared/contract";
import { countingDay, STATS_NEW_PARAM, STATS_VIEW_PARAM } from "@onesend/shared/contract";
import { DurableObject } from "cloudflare:workers";

import { database } from "../shared/database";
import { errorMessage, log } from "../shared/log";
import { PresenceStore } from "../repository/presence.store";
import { VisitRepository } from "../repository/visit.repository";
import type { PresenceDue } from "./presence.policy";
import {
  BROADCAST_DELAY_MS,
  flushAt,
  MAX_STREAMS_PER_NETWORK,
  NETWORK_HEADER,
  nextWake,
} from "./presence.policy";
import { answerClose, sendQuietly } from "./util/socket";

/**
 * The visit counter: one object for the whole site (`PRESENCE_NAME`).
 *
 * Every open page holds a hibernatable WebSocket here; their number is
 * "online". A page load says so when it connects (`STATS_VIEW_PARAM`), and a
 * browser not yet counted today says that too (`STATS_NEW_PARAM`). The object
 * adds them to the day's totals in its own storage, tells every page the new
 * numbers a few seconds later in one message, and copies the totals to the
 * database about once a minute, for `npm run stats`. The numbers it shows are
 * kept in memory by its store, read from storage once after each wake, so a
 * visit writes its count and reads nothing (see PresenceStore).
 *
 * Each socket is tagged with the keyed hash of its network, which the API
 * hands over; the tag only enforces `MAX_STREAMS_PER_NETWORK` and goes when
 * the page closes. Nothing that tells one visitor from another is stored.
 */
export class PresenceObject extends DurableObject<Env> {
  private readonly store: PresenceStore;
  private readonly visits: VisitRepository;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new PresenceStore(ctx.storage);
    this.visits = new VisitRepository(database(env));
    // Keep-alive pings are answered without waking a hibernated object.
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
    // A browser is counted only with a page load: `new` alone, from a
    // reconnection, counts nothing.
    const visitor = view && flags.get(STATS_NEW_PARAM) === "1";
    if (view || visitor) {
      this.store.count(day, view, visitor);
      this.store.markDirty(now);
    }

    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [network]);
    const online = this.openSockets().length;
    if (this.store.notePeak(day, online, now)) this.store.markDirty(now);
    // The new page hears the numbers at once, the others with the next broadcast.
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
    // The alarm fires at the earliest thing due. A broadcast waiting a few
    // seconds more goes out with it: early is as good as on time.
    if (this.store.broadcastAt() !== null) {
      this.store.setBroadcastAt(null);
      this.broadcast(now);
    }
    const copyAt = flushAt(this.due());
    if (copyAt !== null && copyAt <= now) await this.flush(now);
    await this.wake(Date.now(), false);
  }

  /** The pages connected now. A socket that is closing no longer counts. */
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

  /** Tells every page the current numbers, in one message each. */
  private broadcast(now: number): void {
    const sockets = this.openSockets();
    const day = countingDay(now);
    if (this.store.notePeak(day, sockets.length, now)) this.store.markDirty(now);
    const message = JSON.stringify(this.stats(day, sockets.length));
    for (const socket of sockets) sendQuietly(socket, message);
  }

  /** Copies the totals of every day with an unsaved change to the database. */
  private async flush(now: number): Promise<void> {
    const since = this.store.dirtySince();
    if (since === null) return;
    const changes = this.store.changes();
    let saved = true;
    try {
      await this.visits.save(this.store.daysFrom(countingDay(since)));
    } catch (error) {
      // The totals stay here; the next copy, an interval later, tries again.
      saved = false;
      log.warn("presence.flush_failed", { error: errorMessage(error) });
    }
    this.store.markFlushed(now, changes, saved);
  }

  /**
   * Schedules what is due: a broadcast `BROADCAST_DELAY_MS` after a change
   * (`announce`), unless one is already waiting, and the next copy of the
   * totals. The alarm is moved earlier when needed, never later.
   */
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
