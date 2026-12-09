import type {
  LanEvent,
  NoteEvent,
  NoticeEvent,
  SignalEvent,
  StreamMessage,
} from "../../shared/contract";
import { EVENTS_SUBPROTOCOL } from "../../shared/contract";
import { PEER_ID_BYTES, randomBytes, toHex } from "../../shared/protocol";
import { answerClose, closeQuietly, sendQuietly } from "../../shared/util/socket";
import type { Budget } from "./session.rules";
import { EMPTY_BUDGET, takeSignal, takeToggle } from "./session.rules";
import type { DeviceRow, SessionRecord, SessionStore } from "./session.store";

const MAX_STREAMS_PER_DEVICE = 8;

const MAX_STREAMS_PER_SESSION = 64;

const PROGRESS_INTERVAL_MS = 500;

interface Connection {
  deviceId: string;
  peerId: string | null;
  signals: Budget;
  toggles?: Budget;
}

function connectionOf(socket: WebSocket): Connection | null {
  return socket.deserializeAttachment() as Connection | null;
}

function takeOutOfLan(socket: WebSocket, connection: Connection): void {
  connection.peerId = null;
  try {
    socket.serializeAttachment(connection);
  } catch {}
}

export class SessionStreams {
  private lastProgressAt = 0;

  constructor(
    private readonly ctx: DurableObjectState,
    private readonly store: SessionStore,
  ) {
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  open(deviceId: string): Response {
    const own = this.ctx.getWebSockets(deviceId);
    for (const stale of own.slice(0, Math.max(0, own.length - MAX_STREAMS_PER_DEVICE + 1))) {
      this.drop(stale, "too many streams for one device");
    }
    if (this.ctx.getWebSockets().length >= MAX_STREAMS_PER_SESSION) {
      return new Response(null, { status: 429 });
    }

    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [deviceId]);
    const connection: Connection = { deviceId, peerId: null, signals: EMPTY_BUDGET };
    pair[1].serializeAttachment(connection);
    this.sendLan(pair[1]);
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { "sec-websocket-protocol": EVENTS_SUBPROTOCOL },
    });
  }

  receive(socket: WebSocket, message: StreamMessage, record: SessionRecord | null): void {
    const connection = connectionOf(socket);
    if (!connection) return;

    let device: DeviceRow | null = null;
    if (record) device = this.store.findDeviceById(connection.deviceId);
    if (!record || !device || (record.state === "locked" && device.role !== "owner")) {
      if (connection.peerId) this.leaveLan(socket, connection);
      return;
    }

    if (message.type === "lan") {
      const budget = takeToggle(connection.toggles ?? EMPTY_BUDGET, Date.now());
      connection.toggles = budget.state;
      socket.serializeAttachment(connection);
      if (!budget.allowed) return;
      if (message.on && !connection.peerId) {
        connection.peerId = toHex(randomBytes(PEER_ID_BYTES));
        socket.serializeAttachment(connection);
        this.broadcastLan();
      } else if (!message.on && connection.peerId) {
        this.leaveLan(socket, connection);
      } else {
        this.sendLan(socket);
      }
      return;
    }

    if (!connection.peerId || message.to === connection.peerId) return;
    const budget = takeSignal(connection.signals, Date.now());
    connection.signals = budget.state;
    socket.serializeAttachment(connection);
    if (!budget.allowed) return;
    const target = this.lanConnections().find(({ peerId }) => peerId === message.to);
    if (!target) return;
    const event: SignalEvent = { type: "signal", from: connection.peerId, data: message.data };
    sendQuietly(target.socket, JSON.stringify(event));
  }

  closed(socket: WebSocket, code: number, reason: string): void {
    const connection = connectionOf(socket);
    if (connection?.peerId) this.leaveLan(socket, connection);
    answerClose(socket, code, reason);
  }

  isPeerOf(deviceId: string, peerId: string): boolean {
    return this.ctx.getWebSockets().some((socket) => {
      const connection = connectionOf(socket);
      return connection?.peerId === peerId && connection.deviceId === deviceId;
    });
  }

  broadcast(type: NoticeEvent["type"]): void {
    const message = JSON.stringify({ type } satisfies NoticeEvent);
    for (const socket of this.ctx.getWebSockets()) sendQuietly(socket, message);
  }

  broadcastProgress(): void {
    const now = Date.now();
    if (now - this.lastProgressAt < PROGRESS_INTERVAL_MS) return;
    this.lastProgressAt = now;
    this.broadcast("changed");
  }

  broadcastNote(record: SessionRecord, event: NoteEvent): void {
    const message = JSON.stringify(event);
    const roles = new Map<string, DeviceRow["role"] | null>();
    for (const socket of this.ctx.getWebSockets()) {
      const deviceId = connectionOf(socket)?.deviceId;
      if (!deviceId) continue;
      if (record.state === "locked") {
        if (!roles.has(deviceId))
          roles.set(deviceId, this.store.findDeviceById(deviceId)?.role ?? null);
        if (roles.get(deviceId) !== "owner") continue;
      }
      sendQuietly(socket, message);
    }
  }

  dropOutside(): void {
    for (const socket of this.ctx.getWebSockets()) {
      const connection = connectionOf(socket);
      if (!connection || this.store.findDeviceById(connection.deviceId)) continue;
      this.drop(socket, "the session has a new password");
    }
  }

  removeMembersFromLan(): void {
    let changed = false;
    for (const socket of this.ctx.getWebSockets()) {
      const connection = connectionOf(socket);
      if (!connection?.peerId) continue;
      if (this.store.findDeviceById(connection.deviceId)?.role === "owner") continue;
      takeOutOfLan(socket, connection);
      changed = true;
    }
    if (changed) this.broadcastLan();
  }

  end(): void {
    this.broadcast("destroyed");
    for (const socket of this.ctx.getWebSockets()) {
      closeQuietly(socket, 1000, "session destroyed");
    }
  }

  private lanConnections(): { socket: WebSocket; peerId: string }[] {
    const found: { socket: WebSocket; peerId: string }[] = [];
    for (const socket of this.ctx.getWebSockets()) {
      const peerId = connectionOf(socket)?.peerId;
      if (peerId) found.push({ socket, peerId });
    }
    return found;
  }

  private leaveLan(socket: WebSocket, connection: Connection): void {
    takeOutOfLan(socket, connection);
    this.broadcastLan();
  }

  private drop(socket: WebSocket, reason: string): void {
    const connection = connectionOf(socket);
    if (connection?.peerId) this.leaveLan(socket, connection);
    closeQuietly(socket, 1008, reason);
  }

  private broadcastLan(): void {
    for (const socket of this.ctx.getWebSockets()) this.sendLan(socket);
  }

  private sendLan(socket: WebSocket): void {
    const own = connectionOf(socket)?.peerId ?? null;
    const event: LanEvent = {
      type: "lan",
      self: own,
      peers: this.lanConnections()
        .map(({ peerId }) => peerId)
        .filter((peerId) => peerId !== own),
    };
    sendQuietly(socket, JSON.stringify(event));
  }
}
