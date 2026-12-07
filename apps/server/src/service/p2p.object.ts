import type { LanEvent, SignalEvent } from "@onesend/shared/contract";
import { StreamMessage } from "@onesend/shared/contract";
import { PEER_ID_BYTES, randomBytes, toHex } from "@onesend/shared/protocol";
import { DurableObject } from "cloudflare:workers";

import type { Budget } from "./session.policy";
import { EMPTY_BUDGET, takeSignal } from "./session.policy";
import { answerClose, sendQuietly } from "./util/socket";

/** Devices of one network in P2P mode at a time. Each of them connects to all the others. */
export const MAX_P2P_DEVICES = 24;

/**
 * A page pings every 25 seconds, or every minute while it is hidden. One that
 * has been silent for longer has gone without a word, as a phone does that
 * loses its network.
 */
const SILENT_MS = 150_000;

/** What the object remembers about one device, kept on its socket so it survives hibernation. */
interface Device {
  id: string;
  /** When it came. */
  since: number;
  signals: Budget;
}

function deviceOf(socket: WebSocket): Device {
  return socket.deserializeAttachment() as Device;
}

/**
 * Where the devices of one network that are in P2P mode find each other: one
 * object per network, named by the keyed hash of its address.
 *
 * A device is here while its page is in P2P mode, as a hibernatable WebSocket
 * with a random id. The object tells every device which others are here, and
 * passes on the messages by which two of them set up a direct connection.
 * What the devices then send each other goes over that connection: no name,
 * file or text comes through here, and nothing is stored.
 */
export class P2pObject extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Keep-alive pings are answered without waking a hibernated object.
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

  /** A message for another device here is passed on; anything else is ignored. */
  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== "string" || message.length > 32 * 1024) return;
    let parsed: StreamMessage;
    try {
      parsed = StreamMessage.parse(JSON.parse(message));
    } catch {
      return;
    }
    if (parsed.type !== "signal") return;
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

  /** The devices here. A socket that is closing no longer counts. */
  private sockets(): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => socket.readyState === WebSocket.OPEN);
  }

  /** Lets go of the devices that are gone, which would otherwise keep their places. */
  private dropSilent(): void {
    for (const socket of this.sockets()) {
      const pinged = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime();
      const heard = pinged ?? deviceOf(socket).since;
      if (Date.now() - heard > SILENT_MS) socket.close(1001, "silent");
    }
  }

  /** Tells every device which others are here. */
  private announce(): void {
    const here = this.sockets().map((socket) => ({ socket, id: deviceOf(socket).id }));
    for (const { socket, id } of here) {
      const peers = here.map((other) => other.id).filter((other) => other !== id);
      const event: LanEvent = { type: "lan", self: id, peers };
      sendQuietly(socket, JSON.stringify(event));
    }
  }
}
