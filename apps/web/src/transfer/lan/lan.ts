import type { LanEvent, SignalEvent, StreamMessage } from "@onesend/shared/contract";
import type { Bytes, FileMeta, NotePart, SessionKey } from "@onesend/shared/protocol";
import {
  chunkCount,
  chunkRange,
  Codec,
  deriveFileKey,
  deriveMetaKey,
  deriveNoteKey,
  deriveSignalKey,
  fromBase64Url,
  fromHex,
  generateFileId,
  openChunk,
  openFileMeta,
  openNote,
  openSignal,
  sealChunk,
  sealedChunkLimit,
  sealFileMeta,
  sealNote,
  sealSignal,
  toBase64Url,
  toHex,
} from "@onesend/shared/protocol";

import type { CodecSupport } from "../codec";
import { decompress, nativeCodecs } from "../codec";
import type { ChunkSink } from "../download";
import { TransferError } from "../errors";
import { RateMeter } from "../flow";
import { safeLabel } from "../names";
import { isRiskyFileName, safeFileName } from "../names";
import { SharedText } from "../note/shared-text";
import type { LanControl } from "./frames";
import {
  ChunkAssembler,
  chunkFrames,
  FRAME_TYPE_CHUNK,
  FRAME_TYPE_NOTE,
  NoteAssembler,
  noteFrames,
  parseChunkFrame,
  parseControl,
  parseNoteFrame,
} from "./frames";
import type { LinkState, SignalMessage } from "./link";
import { LanLink, SignalMessage as SignalSchema } from "./link";

/**
 * Sharing on the local network: files go from one device of the session
 * straight to the others, over direct connections that only use local
 * addresses, and the devices keep a shared note of their own in step. Nothing
 * is stored on the server: a file can be received only while the device that
 * offers it has the page open, and the note lives only on the devices.
 *
 * The server's part is the event stream: it says which connections have this
 * view open and passes sealed signalling messages between them. Everything
 * the devices then send each other is sealed exactly as it would be for the
 * server (docs/PROTOCOL.md, section 10).
 */

/** Plaintext bytes per chunk on the local network. */
export const LAN_CHUNK_SIZE = 1024 * 1024;

/**
 * The copy of a stored file to take from a nearby device, or null. Every
 * device of a session holds its key, so any of them could offer other bytes
 * under a stored file's id: a copy is taken only from the device that
 * uploaded the file (`isUploader`, which asks the server, the one party that
 * knows), and only when its sealed name and size match the stored record.
 */
export async function pickNearbyCopy(
  copies: readonly LanIncoming[],
  record: { name: string; size: number },
  isUploader: (peerId: string) => Promise<boolean>,
): Promise<LanIncoming | null> {
  for (const copy of copies) {
    if (copy.name !== record.name || copy.size !== record.size) continue;
    if (await isUploader(copy.from).catch(() => false)) return copy;
  }
  return null;
}

/**
 * Marks a promise as handled, so that a caller who follows the transfer
 * through the snapshot instead may ignore it without an unhandled rejection.
 * A caller who awaits it still sees the rejection.
 */
function quiet<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

/** Chunks a sender may be ahead of the last one the receiver acknowledged. */
const ACK_WINDOW = 8;

/**
 * What one peer's messages may hold in memory while they wait their turn: an
 * honest sender stays within the acknowledgement window of each file this
 * device receives from it, plus its notes and control messages. A peer that
 * sends past this loses its connection.
 */
function maxQueuedBytes(receiving: number): number {
  return Math.max(1, receiving) * (ACK_WINDOW + 2) * LAN_CHUNK_SIZE + 2 * 1024 * 1024;
}

/** Note messages waiting to go to one peer. A peer that stops reading loses its connection. */
const MAX_NOTE_OUTBOX_BYTES = 4 * 1024 * 1024;

/** Files one peer may offer at once. Further offers are ignored. */
const MAX_OFFERS_PER_PEER = 500;

/** Snapshots are published at most this often. */
const PUBLISH_MS = 100;

export interface LanPeer {
  id: string;
  /** What the device calls itself, once it has said so. */
  label: string | null;
  state: LinkState;
}

export type DeliveryState = "offered" | "sending" | "done" | "cancelled" | "failed";

/** How a file stands with one device. */
export interface LanDelivery {
  state: DeliveryState;
  sentBytes: number;
  /** Bytes per second, when known. */
  rate: number | null;
  error: unknown;
}

const OFFERED: LanDelivery = { state: "offered", sentBytes: 0, rate: null, error: null };

export interface LanOutgoing {
  id: string;
  name: string;
  size: number;
  createdAt: number;
  /** How the file stands with each connected device. */
  deliveries: Record<string, LanDelivery>;
}

export type IncomingState = "offered" | "receiving" | "done" | "cancelled" | "failed" | "gone";

export interface LanIncoming {
  id: string;
  /** The connection that offered it. */
  from: string;
  /** The stored file this is a copy of, if the sender said so. */
  storedId: string | null;
  /** Name safe to show and to save under. */
  name: string;
  /** The name says the file can run code when opened. */
  risky: boolean;
  size: number;
  state: IncomingState;
  receivedBytes: number;
  /** Bytes per second, when known. */
  rate: number | null;
  receivedAt: number;
  error: unknown;
}

export interface LanSnapshot {
  enabled: boolean;
  /** This connection's id while it is in the view. */
  self: string | null;
  /** Other connections in the view, as the server last said. Known even while this one is not in it. */
  inView: number;
  peers: LanPeer[];
  outgoing: LanOutgoing[];
  incoming: LanIncoming[];
}

export interface LanOptions {
  sessionKey: SessionKey;
  /** How this device calls itself to the others, such as "Chrome · macOS". */
  label: string;
  /** Sends a message on the session's event stream. */
  send: (message: StreamMessage) => void;
  onChange: () => void;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  codecs?: CodecSupport;
  now?: () => number;
}

interface OutgoingItem {
  view: LanOutgoing;
  idBytes: Bytes;
  record: string;
  file: { blob: Blob; meta: FileMeta; key: CryptoKey };
  /** The stored file this is a copy of. */
  storedId: string | null;
}

interface IncomingItem {
  view: LanIncoming;
  idBytes: Bytes;
  chunkSize: number;
  nextIndex: number;
  meter: RateMeter;
  sink: ChunkSink | null;
  key: CryptoKey | null;
  /** Settles the promise `receive` returned, once the item ends. */
  settle: { resolve: () => void; reject: (error: unknown) => void } | null;
  onProgress: ((receivedBytes: number) => void) | null;
}

interface Sending {
  acked: number;
  cancelled: boolean;
  wake: (() => void) | null;
}

interface Peer {
  link: LanLink;
  label: string | null;
  /** Messages from the peer are handled one at a time, in order. */
  inbox: Promise<void>;
  /** Bytes of the messages waiting in `inbox`. */
  queuedBytes: number;
  /** The frames of one chunk or note message go out together; messages take turns. */
  outbox: Promise<void>;
  /** Bytes of the note messages waiting in `outbox`. */
  noteOutboxBytes: number;
  assembler: ChunkAssembler;
  notes: NoteAssembler;
  /** The non-initiating side has received an offer on this link. */
  offered: boolean;
}

export class LanSession {
  /**
   * The note of the local-network view. Its edits go to every connected
   * device, and a device that connects gets what it is missing.
   */
  readonly note = new SharedText();

  private enabled = false;
  private self: string | null = null;
  private inView: string[] = [];
  private readonly peers = new Map<string, Peer>();
  private readonly outgoing = new Map<string, OutgoingItem>();
  private readonly incoming = new Map<string, IncomingItem>();
  private readonly sending = new Map<string, Sending>();
  private readonly keys: Promise<{ meta: CryptoKey; signal: CryptoKey; note: CryptoKey }>;
  private readonly stopNote: () => void;
  private snapshot: LanSnapshot = {
    enabled: false,
    self: null,
    inView: 0,
    peers: [],
    outgoing: [],
    incoming: [],
  };
  private publishTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /**
   * Signalling messages are handled one at a time, in the order they came:
   * opening one is asynchronous, and an address must not be applied before
   * the offer it belongs to.
   */
  private signals: Promise<void> = Promise.resolve();

  constructor(private readonly options: LanOptions) {
    this.keys = Promise.all([
      deriveMetaKey(options.sessionKey),
      deriveSignalKey(options.sessionKey),
      deriveNoteKey(options.sessionKey),
    ]).then(([meta, signal, note]) => ({ meta, signal, note }));
    // Every edit, typed here or arriving from one device, goes to the others.
    // Passing on what arrived keeps the note in step when not every pair of
    // devices could connect; an update a device already has changes nothing
    // there and goes no further.
    this.stopNote = this.note.onUpdate((update, source) => {
      for (const [peerId, peer] of this.peers) {
        if (peerId !== source && peer.link.state === "open") {
          void this.sendNote(peerId, "update", update);
        }
      }
    });
  }

  getSnapshot = (): LanSnapshot => this.snapshot;

  // ── Joining and leaving ───────────────────────────────────────────────────

  /** Joins the local-network view. Other devices in it are connected to as they appear. */
  enable(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.options.send({ type: "lan", on: true });
    this.publish(true);
  }

  /** Leaves the view and closes every connection. The note stays on this device. */
  disable(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.options.send({ type: "lan", on: false });
    for (const id of [...this.peers.keys()]) this.dropPeer(id);
    this.self = null;
    this.publish(true);
  }

  /** The event stream (re)connected: tell the server again whether this connection is in the view. */
  resync(): void {
    this.options.send({ type: "lan", on: this.enabled });
  }

  dispose(): void {
    if (this.enabled) this.options.send({ type: "lan", on: false });
    this.enabled = false;
    this.disposed = true;
    this.stopNote();
    for (const id of [...this.peers.keys()]) this.dropPeer(id);
    if (this.publishTimer) clearTimeout(this.publishTimer);
  }

  handleEvent(event: LanEvent | SignalEvent): void {
    if (this.disposed) return;
    if (event.type === "lan") this.onPresence(event);
    else this.signals = this.signals.then(() => this.onSignal(event)).catch(() => undefined);
  }

  /** Starts again with a device the connection to which failed. */
  retry(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer || !this.self) return;
    const initiator = this.self < peerId;
    this.dropPeer(peerId);
    if (!this.inView.includes(peerId)) return;
    this.connect(peerId);
    if (!initiator) this.sendSignal(peerId, { k: "restart" });
  }

  // ── Sharing ───────────────────────────────────────────────────────────────

  /**
   * Offers a file to every connected device, and to any that connects later.
   * With `storedId`, the file is a copy of one stored on the server: a device
   * that wants that file can take it from here instead. One copy per stored file.
   */
  async shareFile(file: File, storedId?: string): Promise<void> {
    if (storedId && [...this.outgoing.values()].some((item) => item.storedId === storedId)) return;
    const keys = await this.keys;
    const idBytes = generateFileId();
    let modified: number | null = null;
    if (Number.isFinite(file.lastModified)) modified = file.lastModified;
    const meta: FileMeta = {
      name: file.name,
      type: file.type,
      size: file.size,
      modified,
      chunkSize: LAN_CHUNK_SIZE,
    };
    const item: OutgoingItem = {
      view: {
        id: toHex(idBytes),
        name: safeFileName(file.name),
        size: file.size,
        createdAt: this.now(),
        deliveries: {},
      },
      idBytes,
      record: toBase64Url(await sealFileMeta(keys.meta, idBytes, meta)),
      file: { blob: file, meta, key: await deriveFileKey(this.options.sessionKey, idBytes) },
      storedId: storedId ?? null,
    };
    this.addOutgoing(item);
  }

  /** Takes back the copy of a stored file, when that file is deleted. */
  withdrawCopy(storedId: string): void {
    for (const item of this.outgoing.values()) {
      if (item.storedId === storedId) this.withdraw(item.view.id);
    }
  }

  /**
   * Copies of a stored file that connected devices on the same network offer
   * and that can be received now. Any device of the session could offer one;
   * which of them is the file is for `pickNearbyCopy` to decide.
   */
  copiesOf(storedId: string): LanIncoming[] {
    const found: LanIncoming[] = [];
    for (const item of this.incoming.values()) {
      if (item.view.storedId !== storedId || item.view.state !== "offered") continue;
      if (this.peers.get(item.view.from)?.link.state === "open") found.push(item.view);
    }
    return found;
  }

  /** Takes an item back: devices that have not received it can no longer ask for it. */
  withdraw(id: string): void {
    if (!this.outgoing.delete(id)) return;
    for (const [peerId, peer] of this.peers) {
      this.stopSending(peerId, id);
      if (peer.link.state === "open") this.sendControl(peerId, { t: "cancel", id });
    }
    this.publish(true);
  }

  /**
   * Receives a file another device offers, into `sink`. Call from a click:
   * the sink may need one. Resolves when the file is written whole; rejects
   * when it is cancelled, fails, or its sender goes away.
   */
  receive(
    id: string,
    sink: ChunkSink,
    onProgress?: (receivedBytes: number) => void,
  ): Promise<void> {
    const item = this.incoming.get(id);
    const peer = item && this.peers.get(item.view.from);
    if (!item || item.view.state !== "offered" || !peer) {
      const gone = new TransferError("peer_gone", "the item is no longer offered");
      void sink.abort(gone);
      return quiet(Promise.reject(gone));
    }
    item.sink = sink;
    item.nextIndex = 0;
    item.meter = new RateMeter();
    item.onProgress = onProgress ?? null;
    item.view = { ...item.view, state: "receiving", receivedBytes: 0, rate: null, error: null };
    const settled = new Promise<void>((resolve, reject) => {
      item.settle = { resolve, reject };
    });
    this.sendControl(item.view.from, { t: "pull", id });
    this.publish(true);
    return quiet(settled);
  }

  /** Stops receiving a file. */
  cancelReceive(id: string): void {
    const item = this.incoming.get(id);
    if (!item || item.view.state !== "receiving") return;
    this.sendControl(item.view.from, { t: "cancel", id });
    this.finishIncoming(item, "cancelled", null);
  }

  /** Removes an item that is not being received from the list. One still offered is turned down. */
  dismiss(id: string): void {
    const item = this.incoming.get(id);
    if (!item || item.view.state === "receiving") return;
    if (item.view.state === "offered") this.sendControl(item.view.from, { t: "cancel", id });
    this.incoming.delete(id);
    this.publish(true);
  }

  // ── Presence and signalling ───────────────────────────────────────────────

  private onPresence(event: LanEvent): void {
    this.inView = event.peers;
    if (!this.enabled || !event.self) {
      // Not in the view (or the server lost track after a reconnect): no connections.
      for (const id of [...this.peers.keys()]) this.dropPeer(id);
      this.self = event.self;
      if (this.enabled && !event.self) this.options.send({ type: "lan", on: true });
      this.publish(true);
      return;
    }
    if (this.self !== event.self) {
      // A new id: signalling is bound to ids, so connections start over.
      for (const id of [...this.peers.keys()]) this.dropPeer(id);
      this.self = event.self;
    }
    for (const peerId of event.peers) if (!this.peers.has(peerId)) this.connect(peerId);
    for (const peerId of [...this.peers.keys()]) {
      if (!event.peers.includes(peerId)) this.dropPeer(peerId);
    }
    this.publish(true);
  }

  private async onSignal(event: SignalEvent): Promise<void> {
    const self = this.self;
    if (!this.enabled || !self) return;
    const keys = await this.keys;
    let message: SignalMessage;
    try {
      const value = await openSignal(
        keys.signal,
        fromHex(event.from),
        fromHex(self),
        fromBase64Url(event.data),
      );
      const parsed = SignalSchema.safeParse(value);
      if (!parsed.success) return;
      message = parsed.data;
    } catch {
      return; // Not sealed by a device of this session, or not for this connection.
    }
    if (this.self !== self) return;

    let peer = this.peers.get(event.from);
    const initiator = self < event.from;
    if (message.k === "restart") {
      if (initiator) {
        this.dropPeer(event.from);
        this.connect(event.from);
      }
      return;
    }
    if (message.k === "offer" && peer && (peer.offered || peer.link.state !== "connecting")) {
      // The other side started again: so does this one.
      this.dropPeer(event.from);
      peer = undefined;
    }
    if (!peer) {
      if (initiator) return; // Only the other side offers; anything else is stale.
      peer = this.connect(event.from);
    }
    if (message.k === "offer") peer.offered = true;
    try {
      await peer.link.handleSignal(message);
    } catch {
      peer.link.close();
    }
  }

  private sendSignal(peerId: string, message: SignalMessage): void {
    const self = this.self;
    if (!self) return;
    void (async () => {
      const keys = await this.keys;
      const sealed = await sealSignal(keys.signal, fromHex(self), fromHex(peerId), message);
      if (this.self === self) {
        this.options.send({ type: "signal", to: peerId, data: toBase64Url(sealed) });
      }
    })();
  }

  private connect(peerId: string): Peer {
    const self = this.self ?? "";
    const link = new LanLink({
      remote: peerId,
      initiator: self < peerId,
      signal: (message) => this.sendSignal(peerId, message),
      onState: (state) => this.onLinkState(peerId, link, state),
      onText: (text) =>
        this.enqueue(peerId, link, text.length * 2, () => this.onControlText(peerId, text)),
      onBinary: (bytes) =>
        this.enqueue(peerId, link, bytes.length, () => this.onBinary(peerId, bytes)),
      createPeerConnection: this.options.createPeerConnection,
    });
    const peer: Peer = {
      link,
      label: null,
      inbox: Promise.resolve(),
      queuedBytes: 0,
      outbox: Promise.resolve(),
      noteOutboxBytes: 0,
      assembler: new ChunkAssembler((id) => this.sealedLimit(peerId, id)),
      notes: new NoteAssembler(),
      offered: false,
    };
    this.peers.set(peerId, peer);
    link.start().catch(() => link.close());
    return peer;
  }

  private dropPeer(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    this.peers.delete(peerId);
    peer.link.close();
    this.peerGone(peerId);
  }

  /** What a device that is gone leaves behind: its offers end, transfers with it stop. */
  private peerGone(peerId: string): void {
    for (const item of this.incoming.values()) {
      if (item.view.from !== peerId) continue;
      if (item.view.state === "offered") item.view = { ...item.view, state: "gone" };
      else if (item.view.state === "receiving") {
        this.finishIncoming(item, "failed", new TransferError("peer_gone", "the device left"));
      }
    }
    for (const item of this.outgoing.values()) {
      this.stopSending(peerId, item.view.id);
      const delivery = item.view.deliveries[peerId];
      if (delivery && (delivery.state === "offered" || delivery.state === "sending")) {
        const error = new TransferError("peer_gone", "the device left");
        this.setDelivery(item, peerId, { state: "failed", error });
      }
    }
    this.publish(true);
  }

  private onLinkState(peerId: string, link: LanLink, state: LinkState): void {
    if (this.peers.get(peerId)?.link !== link) return;
    if (state === "open") {
      this.sendControl(peerId, { t: "hello", label: this.options.label.slice(0, 80) || "?" });
      for (const item of this.outgoing.values()) this.offer(peerId, item);
      // Ask the other device for the edits of the note this one does not have.
      void this.sendNote(peerId, "state", this.note.stateVector());
    } else if (state === "failed" || state === "closed") {
      this.peerGone(peerId);
    }
    this.publish(true);
  }

  // ── Messages from a peer ──────────────────────────────────────────────────

  private enqueue(peerId: string, link: LanLink, size: number, task: () => Promise<void>): void {
    const peer = this.peers.get(peerId);
    if (!peer || peer.link !== link) return;
    // Counted as it arrives, not when its turn comes: a peer that ignores the
    // acknowledgement window cannot make this device hold more than it allows.
    peer.queuedBytes += size;
    if (peer.queuedBytes > maxQueuedBytes(this.receivingFrom(peerId))) {
      this.dropPeer(peerId);
      return;
    }
    peer.inbox = peer.inbox
      .then(task)
      .catch(() => {
        // A peer that breaks the protocol loses its connection.
        this.dropPeer(peerId);
      })
      .finally(() => {
        peer.queuedBytes -= size;
      });
  }

  /** Files this device is receiving from a peer now. */
  private receivingFrom(peerId: string): number {
    let count = 0;
    for (const item of this.incoming.values()) {
      if (item.view.from === peerId && item.view.state === "receiving") count++;
    }
    return count;
  }

  private async onControlText(peerId: string, text: string): Promise<void> {
    const control = parseControl(text);
    const peer = this.peers.get(peerId);
    if (!control || !peer) return;
    switch (control.t) {
      case "hello":
        peer.label = safeLabel(control.label);
        this.publish();
        return;
      case "item":
        await this.onItem(peerId, control);
        return;
      case "pull": {
        const item = this.outgoing.get(control.id);
        if (item) void this.sendFile(peerId, item);
        else this.sendControl(peerId, { t: "cancel", id: control.id });
        return;
      }
      case "ack": {
        const sending = this.sending.get(`${peerId}:${control.id}`);
        if (sending && control.index > sending.acked) {
          sending.acked = control.index;
          sending.wake?.();
        }
        return;
      }
      case "done": {
        const item = this.outgoing.get(control.id);
        if (item) this.setDelivery(item, peerId, { state: "done" });
        this.stopSending(peerId, control.id);
        return;
      }
      case "cancel": {
        this.stopSending(peerId, control.id);
        const mine = this.outgoing.get(control.id);
        const delivery = mine?.view.deliveries[peerId];
        if (mine && (delivery?.state === "offered" || delivery?.state === "sending")) {
          this.setDelivery(mine, peerId, { state: "cancelled" });
        }
        const theirs = this.incoming.get(control.id);
        if (theirs && theirs.view.from === peerId) {
          if (theirs.view.state === "receiving") {
            this.finishIncoming(theirs, "cancelled", null);
          } else if (theirs.view.state === "offered") {
            theirs.view = { ...theirs.view, state: "gone" };
            this.publish();
          }
        }
        return;
      }
    }
  }

  private async onItem(peerId: string, control: Extract<LanControl, { t: "item" }>): Promise<void> {
    if (this.outgoing.has(control.id)) return;
    const known = this.incoming.get(control.id);
    if (known) {
      // Offered again after a reconnect: a file that was not received can be asked for again.
      const again = ["gone", "cancelled", "failed"].includes(known.view.state);
      if (known.view.from === peerId && again) {
        known.view = { ...known.view, state: "offered", receivedBytes: 0, error: null };
        this.publish();
      }
      return;
    }
    let offered = 0;
    for (const item of this.incoming.values()) if (item.view.from === peerId) offered++;
    if (offered >= MAX_OFFERS_PER_PEER) return;
    const keys = await this.keys;
    const idBytes = fromHex(control.id);
    let meta: FileMeta;
    try {
      meta = await openFileMeta(keys.meta, idBytes, fromBase64Url(control.record));
      chunkCount(meta.size, meta.chunkSize);
    } catch {
      return; // Not readable with this session's key: ignored.
    }
    // The protocol fixes the chunk size on the local network (PROTOCOL §10);
    // a larger one would make this device buffer that much per chunk.
    if (meta.chunkSize !== LAN_CHUNK_SIZE) return;
    this.incoming.set(control.id, {
      view: {
        id: control.id,
        from: peerId,
        storedId: control.file ?? null,
        name: safeFileName(meta.name),
        risky: isRiskyFileName(meta.name),
        size: meta.size,
        state: "offered",
        receivedBytes: 0,
        rate: null,
        receivedAt: this.now(),
        error: null,
      },
      idBytes,
      chunkSize: meta.chunkSize,
      nextIndex: 0,
      meter: new RateMeter(),
      sink: null,
      key: null,
      settle: null,
      onProgress: null,
    });
    this.publish();
  }

  /** How large a sealed chunk of `id` from this peer may be, or null when none is expected. */
  private sealedLimit(peerId: string, id: string): number | null {
    const item = this.incoming.get(id);
    if (!item || item.view.from !== peerId) return null;
    if (item.view.state !== "receiving" && item.view.state !== "cancelled") return null;
    return sealedChunkLimit(item.chunkSize);
  }

  private async onBinary(peerId: string, bytes: Uint8Array): Promise<void> {
    const peer = this.peers.get(peerId);
    if (!peer) return;
    if (bytes[0] === FRAME_TYPE_NOTE) {
      const fragment = parseNoteFrame(bytes);
      const message = fragment && peer.notes.push(fragment);
      if (message) await this.onNote(peerId, message.part, message.sealed);
      return;
    }
    if (bytes[0] !== FRAME_TYPE_CHUNK) return;
    const fragment = parseChunkFrame(bytes);
    if (!fragment) return;
    // Frames of an item that is not being received (taken back, cancelled) are dropped.
    if (this.sealedLimit(peerId, fragment.id) === null) return;
    const chunk = peer.assembler.push(fragment);
    if (!chunk) return;
    const item = this.incoming.get(chunk.id);
    if (!item || item.view.state !== "receiving") return;
    try {
      await this.acceptChunk(peerId, item, chunk.index, chunk.sealed);
    } catch (error) {
      this.sendControl(peerId, { t: "cancel", id: item.view.id });
      this.finishIncoming(item, "failed", error);
    }
  }

  private async acceptChunk(
    peerId: string,
    item: IncomingItem,
    index: number,
    sealed: Bytes,
  ): Promise<void> {
    if (index !== item.nextIndex) {
      throw new TransferError("bad_response", "a chunk arrived out of order");
    }
    const range = chunkRange(index, item.view.size, item.chunkSize);
    item.key ??= await deriveFileKey(this.options.sessionKey, item.idBytes);
    const opened = await openChunk(
      item.key,
      { fileId: item.idBytes, index, final: range.final },
      sealed,
    );
    const plain = await decompress(
      opened.codec,
      opened.payload,
      range.end - range.start,
      this.options.codecs ?? nativeCodecs,
    );
    if (!item.sink) throw new TransferError("bad_response", "no place to write the file");
    await item.sink.write(plain);
    if (item.view.state !== "receiving") return; // Cancelled while writing.
    item.nextIndex += 1;
    item.meter.add(range.end - range.start, this.now());
    item.view = { ...item.view, receivedBytes: range.end, rate: item.meter.rate(this.now()) };
    item.onProgress?.(range.end);
    this.sendControl(peerId, { t: "ack", id: item.view.id, index });
    if (range.final) {
      await item.sink.close();
      item.sink = null;
      this.sendControl(peerId, { t: "done", id: item.view.id });
      this.finishIncoming(item, "done", null);
    } else {
      this.publish();
    }
  }

  private finishIncoming(item: IncomingItem, state: IncomingState, error: unknown): void {
    const sink = item.sink;
    item.sink = null;
    if (sink && state !== "done") void sink.abort(error ?? undefined).catch(() => undefined);
    this.peers.get(item.view.from)?.assembler.drop(item.view.id);
    item.view = { ...item.view, state, error };
    const settle = item.settle;
    item.settle = null;
    item.onProgress = null;
    if (state === "done") settle?.resolve();
    else if (state === "cancelled") {
      settle?.reject(error ?? new TransferError("aborted", "the transfer was cancelled"));
    } else {
      settle?.reject(error ?? new TransferError("peer_gone", "the other device went away"));
    }
    this.publish(true);
  }

  // ── Sending ───────────────────────────────────────────────────────────────

  private addOutgoing(item: OutgoingItem): void {
    this.outgoing.set(item.view.id, item);
    for (const [peerId, peer] of this.peers) {
      if (peer.link.state === "open") this.offer(peerId, item);
    }
    this.publish(true);
  }

  private offer(peerId: string, item: OutgoingItem): void {
    const peer = this.peers.get(peerId);
    if (!peer || peer.link.state !== "open") return;
    if (item.view.deliveries[peerId]?.state === "done") return;
    const control: Extract<LanControl, { t: "item" }> = {
      t: "item",
      id: item.view.id,
      record: item.record,
    };
    if (item.storedId) control.file = item.storedId;
    this.sendControl(peerId, control);
    this.setDelivery(item, peerId, OFFERED);
  }

  private async sendFile(peerId: string, item: OutgoingItem): Promise<void> {
    const file = item.file;
    const key = `${peerId}:${item.view.id}`;
    if (this.sending.has(key)) return;
    const sending: Sending = { acked: -1, cancelled: false, wake: null };
    this.sending.set(key, sending);
    this.setDelivery(item, peerId, { ...OFFERED, state: "sending" });
    const meter = new RateMeter();
    try {
      const chunks = chunkCount(file.meta.size, file.meta.chunkSize);
      for (let index = 0; index < chunks; index++) {
        while (index - sending.acked > ACK_WINDOW && !sending.cancelled) {
          await new Promise<void>((resolve) => {
            sending.wake = resolve;
          });
          sending.wake = null;
        }
        if (sending.cancelled) return;
        const range = chunkRange(index, file.meta.size, file.meta.chunkSize);
        const plain = new Uint8Array(await file.blob.slice(range.start, range.end).arrayBuffer());
        if (plain.length !== range.end - range.start) {
          throw new TransferError("file_changed", "the file changed while it was being sent");
        }
        const sealed = await sealChunk(
          file.key,
          { fileId: item.idBytes, index, final: range.final },
          Codec.None,
          plain,
        );
        if (sending.cancelled) return;
        await this.sendChunk(peerId, item.view.id, index, sealed);
        // Over while the chunk went out: how it ended stands.
        if (sending.cancelled) return;
        meter.add(range.end - range.start, this.now());
        this.setDelivery(item, peerId, { sentBytes: range.end, rate: meter.rate(this.now()) });
      }
    } catch (error) {
      if (sending.cancelled) return;
      this.sendControl(peerId, { t: "cancel", id: item.view.id });
      this.setDelivery(item, peerId, { state: "failed", error });
      this.sending.delete(key);
    }
    // On success the entry stays until the receiver says "done" (or the peer goes).
  }

  private stopSending(peerId: string, id: string): void {
    const key = `${peerId}:${id}`;
    const sending = this.sending.get(key);
    if (!sending) return;
    sending.cancelled = true;
    sending.wake?.();
    this.sending.delete(key);
  }

  /** Sends one sealed chunk; its frames leave together, after any chunk already going out. */
  private sendChunk(peerId: string, id: string, index: number, sealed: Bytes): Promise<void> {
    const peer = this.peers.get(peerId);
    if (!peer) return Promise.reject(new TransferError("peer_gone", "the device left"));
    const link = peer.link;
    const run = peer.outbox.then(async () => {
      for (const frame of chunkFrames(id, index, sealed, link.maxFrameBytes())) {
        await link.sendBinary(frame);
      }
    });
    peer.outbox = run.catch(() => undefined);
    return run;
  }

  private sendControl(peerId: string, control: LanControl): void {
    this.peers.get(peerId)?.link.sendText(JSON.stringify(control));
  }

  // ── The note ──────────────────────────────────────────────────────────────

  /** Seals a note message and sends it; its frames leave together, after anything already going out. */
  private async sendNote(peerId: string, part: NotePart, payload: Uint8Array): Promise<void> {
    const keys = await this.keys;
    const sealed = await sealNote(keys.note, "lan", part, payload);
    const peer = this.peers.get(peerId);
    if (!peer || peer.link.state !== "open") return;
    peer.noteOutboxBytes += sealed.length;
    if (peer.noteOutboxBytes > MAX_NOTE_OUTBOX_BYTES) {
      // It has stopped reading: edits for it would pile up here without end.
      this.dropPeer(peerId);
      return;
    }
    const link = peer.link;
    const run = peer.outbox.then(async () => {
      for (const frame of noteFrames(part, sealed, link.maxFrameBytes())) {
        await link.sendBinary(frame);
      }
    });
    peer.outbox = run.catch(() => undefined);
    await run.catch(() => undefined); // A closed link is noticed through its state.
    peer.noteOutboxBytes -= sealed.length;
  }

  /**
   * A note message from a peer: a state vector, answered with the edits it
   * lacks, or an update to apply. One that cannot be opened or applied is
   * dropped; the peer keeps its connection, since files may still be moving.
   */
  private async onNote(peerId: string, part: NotePart, sealed: Bytes): Promise<void> {
    const keys = await this.keys;
    let payload: Uint8Array;
    try {
      payload = await openNote(keys.note, "lan", part, sealed);
    } catch {
      return;
    }
    if (part === "state") {
      let missing: Uint8Array;
      try {
        missing = this.note.missing(payload);
      } catch {
        return; // Not a state vector.
      }
      await this.sendNote(peerId, "update", missing);
      return;
    }
    try {
      this.note.apply(payload, peerId);
    } catch {
      // Not an update.
    }
  }

  private setDelivery(item: OutgoingItem, peerId: string, change: Partial<LanDelivery>): void {
    const delivery = { ...(item.view.deliveries[peerId] ?? OFFERED), ...change };
    item.view = { ...item.view, deliveries: { ...item.view.deliveries, [peerId]: delivery } };
    this.publish(delivery.state !== "sending");
  }

  // ── Snapshots ─────────────────────────────────────────────────────────────

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** Builds a new snapshot: at once when `now`, otherwise at most every 100 ms. */
  private publish(now = false): void {
    if (this.disposed) return;
    if (now) {
      if (this.publishTimer) clearTimeout(this.publishTimer);
      this.publishTimer = null;
      this.build();
      return;
    }
    this.publishTimer ??= setTimeout(() => {
      this.publishTimer = null;
      this.build();
    }, PUBLISH_MS);
  }

  private build(): void {
    this.snapshot = {
      enabled: this.enabled,
      self: this.self,
      inView: this.inView.length,
      peers: [...this.peers].map(([id, peer]) => ({
        id,
        label: peer.label,
        state: peer.link.state,
      })),
      outgoing: [...this.outgoing.values()].map((item) => item.view),
      incoming: [...this.incoming.values()].map((item) => item.view),
    };
    this.options.onChange();
  }
}
