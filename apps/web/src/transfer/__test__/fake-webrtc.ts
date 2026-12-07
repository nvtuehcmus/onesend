import type { StreamMessage } from "@onesend/shared/contract";
import { randomBytes, toHex } from "@onesend/shared/protocol";

import type { LanSession } from "../lan/lan";

/**
 * Just enough of WebRTC to run two `LanSession`s against each other in Node:
 * peer connections pair up through the session descriptions they exchange,
 * and a data channel hands each message to its twin on a later tick.
 */

type Handler<T> = ((event: T) => void) | null;

class FakeChannel {
  readyState: RTCDataChannelState = "connecting";
  binaryType: BinaryType = "arraybuffer";
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onopen: Handler<Event> = null;
  onclose: Handler<Event> = null;
  onmessage: Handler<MessageEvent> = null;
  onbufferedamountlow: Handler<Event> = null;
  twin: FakeChannel | null = null;

  constructor(private readonly network: FakeNetwork) {}

  send(data: string | Uint8Array): void {
    if (this.readyState !== "open") throw new Error("channel is not open");
    let copy: string | ArrayBuffer;
    if (typeof data === "string") copy = data;
    else copy = data.slice().buffer;
    if (typeof data !== "string") {
      this.network.binaryFrames.push(data.length);
      this.network.binaryPayloads.push(data.slice());
    }
    setTimeout(() => {
      if (this.twin?.readyState === "open") this.twin.onmessage?.({ data: copy } as MessageEvent);
    }, 0);
  }

  open(): void {
    this.readyState = "open";
    this.onopen?.(new Event("open"));
  }

  close(): void {
    if (this.readyState === "closed") return;
    this.readyState = "closed";
    this.onclose?.(new Event("close"));
    this.twin?.close();
  }
}

class FakePeerConnection {
  connectionState: RTCPeerConnectionState = "new";
  signalingState: RTCSignalingState = "stable";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  readonly sctp = { maxMessageSize: 16 * 1024 };
  onicecandidate: Handler<{ candidate: RTCIceCandidateInit | null }> = null;
  onconnectionstatechange: Handler<Event> = null;
  ondatachannel: Handler<{ channel: FakeChannel }> = null;
  readonly token = toHex(randomBytes(8));
  channel: FakeChannel | null = null;

  constructor(private readonly network: FakeNetwork) {}

  createDataChannel(): FakeChannel {
    this.channel = new FakeChannel(this.network);
    return this.channel;
  }

  private description(type: "offer" | "answer"): RTCSessionDescriptionInit {
    const lines = ["v=0", `a=fake:${this.token}`, ...this.network.candidates.map((c) => `a=${c}`)];
    return { type, sdp: `${lines.join("\r\n")}\r\n` };
  }

  createOffer(): Promise<RTCSessionDescriptionInit> {
    return Promise.resolve(this.description("offer"));
  }

  createAnswer(): Promise<RTCSessionDescriptionInit> {
    return Promise.resolve(this.description("answer"));
  }

  setLocalDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = description;
    if (description.type === "offer") this.signalingState = "have-local-offer";
    else this.signalingState = "stable";
    this.network.register(this);
    setTimeout(() => {
      for (const candidate of this.network.candidates) {
        this.onicecandidate?.({ candidate: { candidate, sdpMid: "0", sdpMLineIndex: 0 } });
      }
      this.onicecandidate?.({ candidate: null });
    }, 0);
    return Promise.resolve();
  }

  setRemoteDescription(description: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = description;
    this.network.remoteSdps.push(description.sdp ?? "");
    if (description.type === "answer") {
      this.signalingState = "stable";
      const token = /a=fake:([0-9a-f]+)/.exec(description.sdp ?? "")?.[1] ?? "";
      this.network.connect(this, token);
    }
    return Promise.resolve();
  }

  addIceCandidate(candidate: RTCIceCandidateInit): Promise<void> {
    this.network.addedCandidates.push(candidate.candidate ?? "");
    return Promise.resolve();
  }

  /** The candidate pair in use, reported the standard way (through the transport). */
  getStats(): Promise<RTCStatsReport> {
    const entries: [string, Record<string, unknown>][] = [
      ["T1", { id: "T1", type: "transport", selectedCandidatePairId: "P1" }],
      ["P1", { id: "P1", type: "candidate-pair", localCandidateId: "L1", remoteCandidateId: "R1" }],
      ["R1", { id: "R1", type: "remote-candidate", address: this.network.remoteAddress }],
    ];
    return Promise.resolve(new Map(entries) as unknown as RTCStatsReport);
  }

  setState(state: RTCPeerConnectionState): void {
    this.connectionState = state;
    this.onconnectionstatechange?.(new Event("connectionstatechange"));
  }

  close(): void {
    this.connectionState = "closed";
    this.channel?.close();
  }
}

export class FakeNetwork {
  /** When false, connections fail, as on a network that keeps devices apart. */
  reachable = true;
  /** The address the browser reports for the other end of an open connection. */
  remoteAddress = "6f1c2b8e-9d4a-4c11-8f3e-2a7b5c9d0e1f.local";
  /** What every connection gathers: one local (mDNS) address and one public one. */
  candidates = [
    "candidate:1 1 udp 2113937151 6f1c2b8e-9d4a-4c11-8f3e-2a7b5c9d0e1f.local 50000 typ host generation 0",
    "candidate:2 1 udp 1677729535 203.0.113.9 50001 typ srflx raddr 0.0.0.0 rport 0 generation 0",
    "candidate:3 1 udp 2113937151 2001:db8::5 50002 typ host generation 0",
  ];
  readonly configs: RTCConfiguration[] = [];
  readonly addedCandidates: string[] = [];
  readonly remoteSdps: string[] = [];
  /** Sizes of the binary frames sent, in order. */
  readonly binaryFrames: number[] = [];
  /** The binary frames themselves, in order. */
  readonly binaryPayloads: Uint8Array[] = [];
  private readonly byToken = new Map<string, FakePeerConnection>();
  /** The open connections, each as the side that offered it has it. */
  private readonly open: FakePeerConnection[] = [];

  create = (config: RTCConfiguration): RTCPeerConnection => {
    this.configs.push(config);
    return new FakePeerConnection(this) as unknown as RTCPeerConnection;
  };

  register(pc: FakePeerConnection): void {
    this.byToken.set(pc.token, pc);
  }

  /** The offering side received the answer: pair the two and open the channel. */
  connect(offerer: FakePeerConnection, answererToken: string): void {
    const answerer = this.byToken.get(answererToken);
    setTimeout(() => {
      if (!answerer || !this.reachable || !offerer.channel) {
        offerer.setState("failed");
        answerer?.setState("failed");
        return;
      }
      const theirs = new FakeChannel(this);
      offerer.channel.twin = theirs;
      theirs.twin = offerer.channel;
      answerer.channel = theirs;
      answerer.ondatachannel?.({ channel: theirs });
      offerer.setState("connected");
      answerer.setState("connected");
      offerer.channel.open();
      theirs.open();
      this.open.push(offerer);
    }, 0);
  }

  /** Cuts every open connection. The side that offered it notices, the other does not yet. */
  cut(): void {
    for (const offerer of this.open.splice(0)) {
      if (offerer.channel) offerer.channel.twin = null;
      offerer.setState("failed");
    }
  }
}

/**
 * The server's part, as the session object plays it: who is in the view, and
 * passing sealed messages to the connection they name.
 */
export class FakeRelay {
  private readonly connections: { lan: LanSession | null; peerId: string | null }[] = [];
  /** Signalling between two sessions this returns true for is dropped: they never connect. */
  blocked: (one: LanSession | null, two: LanSession | null) => boolean = () => false;

  /** A `send` for a new connection; `bind` gives it the session it belongs to. */
  connection(): { send: (message: StreamMessage) => void; bind: (lan: LanSession) => void } {
    const connection: { lan: LanSession | null; peerId: string | null } = {
      lan: null,
      peerId: null,
    };
    this.connections.push(connection);
    return {
      bind: (lan) => {
        connection.lan = lan;
      },
      send: (message) =>
        setTimeout(() => {
          if (message.type === "lan") {
            if (message.on && !connection.peerId) connection.peerId = toHex(randomBytes(16));
            if (!message.on) connection.peerId = null;
            this.broadcast();
            return;
          }
          if (!connection.peerId) return;
          const target = this.connections.find((other) => other.peerId === message.to);
          if (!target || this.blocked(connection.lan, target.lan)) return;
          target.lan?.handleEvent({ type: "signal", from: connection.peerId, data: message.data });
        }, 0),
    };
  }

  private broadcast(): void {
    const inView = this.connections.filter((c) => c.peerId).map((c) => c.peerId!);
    for (const connection of this.connections) {
      connection.lan?.handleEvent({
        type: "lan",
        self: connection.peerId,
        peers: inView.filter((id) => id !== connection.peerId),
      });
    }
  }
}
