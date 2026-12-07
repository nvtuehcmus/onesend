import type { LanEvent, SignalEvent, StreamMessage } from "@onesend/shared/contract";
import { SignalEvent as SignalEventSchema, z } from "@onesend/shared/contract";
import type { Bytes, SessionKey } from "@onesend/shared/protocol";
import {
  fromBase64Url,
  fromUtf8,
  generateSessionKeyBytes,
  importSessionKey,
  toBase64Url,
  utf8,
} from "@onesend/shared/protocol";

import type { LanSnapshot } from "../lan/lan";
import { LanSession } from "../lan/lan";
import { LanLink, SignalMessage } from "../lan/link";
import { safeLabel } from "../names";

/**
 * P2P mode: devices on one network find each other, and two of them connect
 * and share directly (docs/PROTOCOL.md, section 12).
 *
 * The server says which devices came from the same internet address, and
 * passes on what each pair of them needs to open a direct link. One address
 * is not one network (a phone carrier puts thousands of phones behind one),
 * so a device shows up here only once its link has opened, which happens over
 * local addresses alone. On that link the devices say what they are called
 * and whether their person wants to connect. Once both do, the two leave the
 * others and share through a `LanSession`, which reaches the other device
 * over the link they have instead of through the server.
 */

/** What two devices say to each other on their link. */
const Message = z.discriminatedUnion("t", [
  /**
   * The first message: what the device is called, such as "Blue Cat" and
   * "Chrome · macOS", and a fresh key. The two share under the key of the
   * device that opened the link.
   */
  z.object({ t: z.literal("hello"), name: z.string(), label: z.string(), key: z.string() }),
  /** Its person wants to connect, or does not (any more). */
  z.object({ t: z.literal("want"), on: z.boolean() }),
  /** Its `LanSession` says something to the other one, sealed. */
  z.object({ t: z.literal("signal"), data: SignalEventSchema.shape.data }),
]);
type Message = z.infer<typeof Message>;

/** Characters in the name of a device. */
export const MAX_DEVICE_NAME = 20;

/** How often a device that could not be reached is tried again. */
const CALL_AGAIN_MS = 5000;

/**
 * Where this device stands with another: neither asks to connect, this one
 * asks (`sent`) or was turned down (`refused`), or the other one asks (`received`).
 */
export type P2pRequest = "none" | "sent" | "refused" | "received";

export interface P2pDevice {
  id: string;
  /** What it calls itself, safe to show. */
  name: string;
  /** Its browser and system, as it says. */
  label: string;
  request: P2pRequest;
}

export interface P2pConnection {
  device: P2pDevice;
  lan: LanSession;
  view: LanSnapshot;
  /** The other device is gone. What it sent is still here. */
  over: boolean;
}

export interface P2pSnapshot {
  /** The devices that can be connected to. */
  devices: P2pDevice[];
  /** How many devices came from the same address but cannot be reached directly. */
  unreachable: number;
  connection: P2pConnection | null;
}

export interface P2pOptions {
  /** What this device is called. */
  name: string;
  /** Its browser and system. */
  label: string;
  /** Opens the server's stream of this mode (`routes.p2pLive`). */
  openStream: (onEvent: (event: LanEvent | SignalEvent) => void) => {
    send: (message: StreamMessage) => void;
    stop: () => void;
  };
  onChange: (snapshot: P2pSnapshot) => void;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
}

/** Another device, from when one of the two calls the other. */
interface Found {
  id: string;
  link: LanLink;
  /** This device called the other, and so opens the link. */
  initiator: boolean;
  /** The key this device made for the two. */
  key: Bytes;
  /** What it has said of itself; null until it has. */
  about: { name: string; label: string; sessionKey: SessionKey } | null;
  request: P2pRequest;
  /** Its messages are handled one at a time, in order. */
  inbox: Promise<void>;
}

function viewOf({ id, about, request }: Found): P2pDevice {
  return { id, name: about?.name ?? "?", label: about?.label ?? "?", request };
}

/** One search for devices, and the connection it ends in. */
export class P2p {
  private self = "";
  /** The devices that came from the same address. */
  private here: readonly string[] = [];
  /** Those of them that could not be reached the last time one of the two called. */
  private readonly missed = new Set<string>();
  private readonly found = new Map<string, Found>();
  private connected: { device: Found; lan: LanSession; over: boolean } | null = null;
  private closed = false;
  private readonly stream: ReturnType<P2pOptions["openStream"]>;
  private readonly timer: ReturnType<typeof setInterval>;

  constructor(private readonly options: P2pOptions) {
    this.stream = options.openStream((event) => {
      if (event.type === "lan") this.onPresence(event);
      else this.onSignal(event);
    });
    this.timer = setInterval(() => this.call(), CALL_AGAIN_MS);
  }

  /** The person wants to connect to a device: asks it, or accepts what it asked. */
  connect(id: string): void {
    const device = this.found.get(id);
    if (!device) return;
    this.say(device, { t: "want", on: true });
    const asked = device.request === "received";
    device.request = "sent";
    if (asked) this.share(device);
    this.publish();
  }

  /** The person turns a device down, or no longer wants to connect to it. */
  decline(id: string): void {
    const device = this.found.get(id);
    if (!device) return;
    this.say(device, { t: "want", on: false });
    device.request = "none";
    this.publish();
  }

  /** Leaves the other devices. Nothing more is heard from this search. */
  close(): void {
    this.closed = true;
    this.stopLooking();
    for (const device of [...this.found.values()]) this.drop(device);
    this.connected?.lan.dispose();
  }

  // ── Finding the others ────────────────────────────────────────────────────

  private onPresence(event: LanEvent): void {
    if (event.self !== this.self) {
      // The stream was opened again, under a new id: the links were made under the old one.
      for (const device of [...this.found.values()]) this.drop(device);
      this.missed.clear();
      this.self = event.self ?? "";
    }
    this.here = event.peers;
    for (const device of [...this.found.values()]) {
      // A device that connects to this one leaves the stream as well: an open link speaks for itself.
      if (!this.here.includes(device.id) && device.link.state !== "open") this.drop(device);
    }
    this.call();
    this.publish();
  }

  /**
   * Calls the devices it has no link to: those that have just come, and those
   * it could not reach or has lost. Of two devices, the one whose id sorts
   * first calls.
   */
  private call(): void {
    for (const id of this.here) if (this.self < id && !this.found.has(id)) this.open(id);
  }

  private onSignal(event: SignalEvent): void {
    try {
      const message = SignalMessage.parse(JSON.parse(fromUtf8(fromBase64Url(event.data))));
      // The other device calls; if it had a link before, that one is lost.
      if (message.k === "offer" && event.from < this.self) this.open(event.from);
      const link = this.found.get(event.from)?.link;
      link?.handleSignal(message).catch(() => link.close());
    } catch {
      this.found.get(event.from)?.link.close();
    }
  }

  /** Opens a link to a device, in place of the one there was. */
  private open(id: string): void {
    const before = this.found.get(id);
    const initiator = this.self < id;
    const link = new LanLink({
      remote: id,
      initiator,
      signal: (message) => {
        const data = toBase64Url(utf8(JSON.stringify(message)));
        this.stream.send({ type: "signal", to: id, data });
      },
      onState: (state) => {
        if (state === "open") this.greet(device);
        else this.onLinkEnd(device);
      },
      onText: (text) => {
        device.inbox = device.inbox
          .then(() => this.onMessage(device, text))
          .catch(() => link.close()); // It breaks the protocol.
      },
      onBinary: () => link.close(),
      createPeerConnection: this.options.createPeerConnection,
    });
    const device: Found = {
      id,
      link,
      initiator,
      key: generateSessionKeyBytes(),
      about: null,
      request: "none",
      inbox: Promise.resolve(),
    };
    this.found.set(id, device);
    before?.link.close();
    link.start().catch(() => link.close());
  }

  private stopLooking(): void {
    clearInterval(this.timer);
    this.stream.stop();
  }

  private drop(device: Found): void {
    this.found.delete(device.id);
    device.link.close();
  }

  private onLinkEnd(device: Found): void {
    if (this.found.get(device.id) !== device) return;
    this.drop(device);
    if (!device.about) this.missed.add(device.id);
    if (this.connected) this.end();
    this.publish();
  }

  // ── What two devices say ──────────────────────────────────────────────────

  private say(device: Found, message: Message): void {
    device.link.sendText(JSON.stringify(message));
  }

  private greet(device: Found): void {
    const { name, label } = this.options;
    this.say(device, { t: "hello", name, label, key: toBase64Url(device.key) });
  }

  private async onMessage(device: Found, text: string): Promise<void> {
    const message = Message.parse(JSON.parse(text));
    if (message.t === "hello") {
      let key = device.key;
      if (!device.initiator) key = fromBase64Url(message.key);
      device.about = {
        name: safeLabel(message.name, MAX_DEVICE_NAME),
        label: safeLabel(message.label),
        sessionKey: await importSessionKey(key),
      };
      this.missed.delete(device.id);
    } else if (message.t === "want") {
      this.onWant(device, message.on);
    } else {
      this.connected?.lan.handleEvent({ type: "signal", from: device.id, data: message.data });
    }
    this.publish();
  }

  private onWant(device: Found, on: boolean): void {
    if (this.connected) {
      // Taken back just as this device accepted.
      if (!on) this.end();
    } else if (on && device.request === "sent") {
      this.share(device);
    } else if (on) {
      device.request = "received";
    } else if (device.request === "sent") {
      device.request = "refused";
    } else if (device.request === "received") {
      device.request = "none";
    }
  }

  // ── Sharing with one of them ──────────────────────────────────────────────

  private share(device: Found): void {
    if (!device.about) return;
    for (const other of [...this.found.values()]) if (other !== device) this.drop(other);
    this.stopLooking();
    const lan = new LanSession({
      sessionKey: device.about.sessionKey,
      label: this.options.label,
      send: (message) => {
        if (message.type === "signal") this.say(device, { t: "signal", data: message.data });
      },
      onChange: () => {
        const { peers } = lan.getSnapshot();
        const alive = peers.some(({ state }) => state === "connecting" || state === "open");
        if (this.connected && !alive) this.end();
        this.publish();
      },
      createPeerConnection: this.options.createPeerConnection,
    });
    lan.enable();
    lan.handleEvent({ type: "lan", self: this.self, peers: [device.id] });
    this.connected = { device, lan, over: false };
  }

  /** The other device is gone. */
  private end(): void {
    if (!this.connected || this.connected.over) return;
    this.connected.over = true;
    this.drop(this.connected.device);
    this.connected.lan.disable();
  }

  private publish(): void {
    if (this.closed) return;
    let connection: P2pConnection | null = null;
    if (this.connected) {
      const { device, lan, over } = this.connected;
      connection = { device: viewOf(device), lan, view: lan.getSnapshot(), over };
    }
    this.options.onChange({
      devices: [...this.found.values()].filter(({ about }) => about !== null).map(viewOf),
      unreachable: this.here.filter((id) => this.missed.has(id)).length,
      connection,
    });
  }
}
