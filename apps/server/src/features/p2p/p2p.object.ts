import { DurableObject } from "cloudflare:workers";

import type { LanEvent, SignalEvent } from "../../shared/contract";
import { PEER_ID_BYTES, randomBytes, toHex } from "../../shared/protocol";
import { answerClose, readStreamMessage, sendQuietly } from "../../shared/util/socket";
import type { Budget } from "../session/session.rules";
import { EMPTY_BUDGET, takeSignal } from "../session/session.rules";

export const MAX_P2P_DEVICES = 24;

const SILENT_MS = 150_000;

interface Device {
  id: string;
  since: number;
  signals: Budget;
}

function deviceOf(socket: WebSocket): Device {
  return socket.deserializeAttachment() as Device;
}

export class P2pObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override fetch(): Response {
    this.dropSilent();
    if (this.sockets().length >= MAX_P2P_DEVICES) return new Response(null, { status: 429 });
    const pair = new WebSocketPair();
    const id = toHex(randomBytes(PEER_ID_BYTES));
    this.ctx.acceptWebSocket(pair[1], [id]);
    const device: Device = { id, since: Date.now(), signals: EMPTY_BUDGET };
    pair[1].serializeAttachment(device);
    this.announce();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    const parsed = readStreamMessage(message);
    if (parsed?.type !== "signal") return;
    const device = deviceOf(socket);
    const { allowed, state } = takeSignal(device.signals, Date.now());
    socket.serializeAttachment({ ...device, signals: state } satisfies Device);
    if (!allowed) return;
    const event: SignalEvent = { type: "signal", from: device.id, data: parsed.data };
    for (const target of this.ctx.getWebSockets(parsed.to)) {
      sendQuietly(target, JSON.stringify(event));
    }
  }

  override webSocketClose(socket: WebSocket, code: number, reason: string): void {
    answerClose(socket, code, reason);
    this.announce();
  }

  override webSocketError(): void {
    this.announce();
  }

  private sockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN);
  }

  private dropSilent(): void {
    for (const socket of this.sockets()) {
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime();
      const heard = pinged ?? deviceOf(socket).since;
      if (Date.now() - heard > SILENT_MS) socket.close(1001, "silent");
    }
  }

  private announce(): void {
    const here = this.sockets().map((socket) => ({ socket, id: deviceOf(socket).id }));
    for (const { socket, id } of here) {
      const peers = here.map((other) => other.id).filter((other) => other !== id);
      const event: LanEvent = { type: "lan", self: id, peers };
      sendQuietly(socket, JSON.stringify(event));
    }
  }
}
