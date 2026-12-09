import { z } from "@onesend/server/contract";

import { isLocalCandidate, routeIsLocal, withLocalCandidatesOnly } from "./candidates";

export const SignalMessage = z.discriminatedUnion("k", [
  z.object({ k: z.literal("offer"), sdp: z.string().max(10_000) }),
  z.object({ k: z.literal("answer"), sdp: z.string().max(10_000) }),
  z.object({
    k: z.literal("ice"),
    candidate: z.string().max(500),
    mid: z.string().max(32).nullable(),
    line: z.number().int().min(0).max(64).nullable(),
  }),
  z.object({ k: z.literal("restart") }),
]);
export type SignalMessage = z.infer<typeof SignalMessage>;

export type LinkState = "connecting" | "open" | "failed" | "closed";

export interface LinkOptions {
  remote: string;
  initiator: boolean;
  signal: (message: SignalMessage) => void;
  onState: (state: LinkState) => void;
  onText: (text: string) => void;
  onBinary: (bytes: Uint8Array) => void;
  createPeerConnection?: (config: RTCConfiguration) => RTCPeerConnection;
  openTimeoutMs?: number;
}

const HIGH_WATER = 4 * 1024 * 1024;
const LOW_WATER = 1024 * 1024;

const PREFERRED_FRAME_BYTES = 64 * 1024;

const MAX_EARLY_BYTES = 4 * 1024 * 1024;

export class LanLink {
  state: LinkState = "connecting";
  private readonly pc: RTCPeerConnection;
  private channel: RTCDataChannel | null = null;
  private readonly pendingCandidates: RTCIceCandidateInit[] = [];
  private readonly timer: ReturnType<typeof setTimeout>;
  private drained: (() => void) | null = null;
  private confirming = false;
  private confirmed = false;
  private readonly early: (string | ArrayBuffer)[] = [];
  private earlyBytes = 0;

  constructor(private readonly options: LinkOptions) {
    const create = options.createPeerConnection ?? ((config) => new RTCPeerConnection(config));
    this.pc = create({ iceServers: [], iceCandidatePoolSize: 0 });
    this.pc.onicecandidate = (event) => {
      const candidate = event.candidate;
      if (!candidate?.candidate || !isLocalCandidate(candidate.candidate)) return;
      options.signal({
        k: "ice",
        candidate: candidate.candidate,
        mid: candidate.sdpMid,
        line: candidate.sdpMLineIndex,
      });
    };
    this.pc.onconnectionstatechange = () => {
      const state = this.pc.connectionState;
      if (state === "failed") this.setState("failed");
      else if (state === "closed") this.setState("closed");
    };
    this.pc.ondatachannel = (event) => this.attach(event.channel);
    this.timer = setTimeout(() => {
      if (this.state === "connecting") this.fail();
    }, options.openTimeoutMs ?? 20_000);
  }

  async start(): Promise<void> {
    if (!this.options.initiator) return;
    this.attach(this.pc.createDataChannel("onesend", { ordered: true }));
    await this.pc.setLocalDescription(await this.pc.createOffer());
    const sdp = withLocalCandidatesOnly(this.pc.localDescription?.sdp ?? "");
    if (sdp === null) return this.fail();
    this.options.signal({ k: "offer", sdp });
  }

  async handleSignal(message: SignalMessage): Promise<void> {
    if (this.state === "closed" || this.state === "failed") return;
    if (message.k === "offer") {
      if (this.options.initiator) return;
      const remote = withLocalCandidatesOnly(message.sdp);
      if (remote === null) return this.fail();
      await this.pc.setRemoteDescription({ type: "offer", sdp: remote });
      await this.pc.setLocalDescription(await this.pc.createAnswer());
      const sdp = withLocalCandidatesOnly(this.pc.localDescription?.sdp ?? "");
      if (sdp === null) return this.fail();
      this.options.signal({ k: "answer", sdp });
      await this.flushCandidates();
    } else if (message.k === "answer") {
      if (!this.options.initiator || this.pc.signalingState !== "have-local-offer") return;
      const remote = withLocalCandidatesOnly(message.sdp);
      if (remote === null) return this.fail();
      await this.pc.setRemoteDescription({ type: "answer", sdp: remote });
      await this.flushCandidates();
    } else if (message.k === "ice") {
      if (!isLocalCandidate(message.candidate)) return;
      const candidate = {
        candidate: message.candidate,
        sdpMid: message.mid,
        sdpMLineIndex: message.line,
      };
      if (this.pc.remoteDescription) await this.pc.addIceCandidate(candidate);
      else this.pendingCandidates.push(candidate);
    }
  }

  maxFrameBytes(): number {
    const limit = this.pc.sctp?.maxMessageSize;
    if (limit && limit > 0) return Math.min(PREFERRED_FRAME_BYTES, limit);
    return PREFERRED_FRAME_BYTES;
  }

  sendText(text: string): void {
    if (this.channel?.readyState === "open") this.channel.send(text);
  }

  async sendBinary(bytes: Uint8Array): Promise<void> {
    const channel = this.channel;
    if (!channel || channel.readyState !== "open") throw new Error("the connection is closed");
    while (channel.bufferedAmount > HIGH_WATER) {
      await new Promise<void>((resolve) => {
        this.drained = resolve;
      });
      if (channel.readyState !== "open") throw new Error("the connection is closed");
    }
    channel.send(bytes as Uint8Array<ArrayBuffer>);
  }

  close(): void {
    clearTimeout(this.timer);
    this.channel?.close();
    this.pc.close();
    this.setState("closed");
  }

  private fail(): void {
    clearTimeout(this.timer);
    this.channel?.close();
    this.pc.close();
    this.setState("failed");
  }

  private attach(channel: RTCDataChannel): void {
    if (this.channel) return;
    this.channel = channel;
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = LOW_WATER;
    channel.onbufferedamountlow = () => {
      const wake = this.drained;
      this.drained = null;
      wake?.();
    };
    channel.onopen = () => {
      void this.opened();
    };
    channel.onclose = () => {
      const wake = this.drained;
      this.drained = null;
      wake?.();
      if (this.state === "open" || this.state === "connecting") this.setState("closed");
    };
    channel.onmessage = (event: MessageEvent) => {
      const data: unknown = event.data;
      if (typeof data !== "string" && !(data instanceof ArrayBuffer)) return;
      if (this.confirmed) {
        this.deliver(data);
        return;
      }
      if (typeof data === "string") this.earlyBytes += data.length * 2;
      else this.earlyBytes += data.byteLength;
      if (this.earlyBytes > MAX_EARLY_BYTES) this.fail();
      else this.early.push(data);
    };
    if (channel.readyState === "open") void this.opened();
  }

  private async opened(): Promise<void> {
    if (this.confirming) return;
    this.confirming = true;
    const local = await routeIsLocal(this.pc);
    if (this.state !== "connecting") return;
    if (!local) return this.fail();
    clearTimeout(this.timer);
    this.confirmed = true;
    this.setState("open");
    for (const data of this.early.splice(0)) this.deliver(data);
    this.earlyBytes = 0;
  }

  private deliver(data: string | ArrayBuffer): void {
    if (typeof data === "string") this.options.onText(data);
    else this.options.onBinary(new Uint8Array(data));
  }

  private async flushCandidates(): Promise<void> {
    for (const candidate of this.pendingCandidates.splice(0)) {
      await this.pc.addIceCandidate(candidate);
    }
  }

  private setState(state: LinkState): void {
    if (this.state === state || this.state === "closed") return;
    if (this.state === "failed" && state !== "closed") return;
    this.state = state;
    this.options.onState(state);
  }
}
