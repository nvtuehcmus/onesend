import type { SessionKey } from "@onesend/shared/protocol";
import { generateSessionKeyBytes, importSessionKey, randomBytes } from "@onesend/shared/protocol";
import { beforeEach, describe, expect, it } from "vitest";

import {
  isLocalAddress,
  isLocalCandidate,
  routeIsLocal,
  selectedRemoteAddress,
  withLocalCandidatesOnly,
} from "../lan/candidates";
import {
  ChunkAssembler,
  chunkFrames,
  NoteAssembler,
  noteFrames,
  parseChunkFrame,
  parseControl,
  parseNoteFrame,
} from "../lan/frames";
import { TransferError } from "../errors";
import type { LanSnapshot } from "../lan/lan";
import { LAN_CHUNK_SIZE, LanSession, pickNearbyCopy } from "../lan/lan";
import type { LanLink } from "../lan/link";
import { MemorySink } from "./fake-server";
import { FakeNetwork, FakeRelay } from "./fake-webrtc";

/** Random bytes of any length; `crypto.getRandomValues` gives at most 64 KiB per call. */
function noise(length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length);
  for (let offset = 0; offset < length; offset += 65_536) {
    out.set(randomBytes(Math.min(65_536, length - offset)), offset);
  }
  return out;
}

/** An mDNS name as browsers make them. */
const MDNS = "6f1c2b8e-9d4a-4c11-8f3e-2a7b5c9d0e1f.local";

async function waitFor(test: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!test()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("local addresses", () => {
  it("accept mDNS names, private, link-local and loopback addresses", () => {
    for (const address of [
      "6f1c2b8e-9d4a-4c11-8f3e-2a7b5c9d0e1f.local",
      "10.0.0.7",
      "172.16.4.1",
      "172.31.255.254",
      "192.168.1.20",
      "169.254.3.3",
      "127.0.0.1",
      "fd12:3456::1",
      "fe80::1c2b:3a4d",
      "::1",
    ]) {
      expect(isLocalAddress(address), address).toBe(true);
    }
  });

  it("refuse public addresses and anything that is not an address", () => {
    for (const address of [
      "203.0.113.9",
      "172.32.0.1",
      "8.8.8.8",
      "2001:db8::5",
      "2606:4700::1",
      "example.com",
      "local",
      "192.168.1",
      "999.168.1.1",
      "010.0.0.1",
      "printer.local",
      "fe80::1%en0",
      "::ffff:10.0.0.1",
      "::",
    ]) {
      expect(isLocalAddress(address), address).toBe(false);
    }
  });

  it("let through host candidates on local addresses only", () => {
    const host = (address: string) =>
      `candidate:1 1 udp 2113937151 ${address} 50000 typ host generation 0`;
    expect(isLocalCandidate(host("192.168.1.20"))).toBe(true);
    expect(isLocalCandidate(`a=${host(MDNS)}`)).toBe(true);
    expect(isLocalCandidate(host("2001:db8::5"))).toBe(false);
    expect(
      isLocalCandidate("candidate:2 1 udp 1677729535 192.168.1.20 50001 typ srflx raddr 0.0.0.0"),
    ).toBe(false);
    expect(isLocalCandidate("candidate:3 1 udp 1 192.168.1.20 3478 typ relay")).toBe(false);
    expect(isLocalCandidate("")).toBe(false);
  });

  it("refuse a candidate a browser could read differently", () => {
    for (const candidate of [
      // A browser splits only at spaces: it reads 203.0.113.5 as the address here.
      "candidate:x\ty\tz\tw\t10.0.0.1 1 udp 2122260223 203.0.113.5 50000 typ host",
      "candidate:x y 1 udp 2122260223 10.0.0.1 50000 typ host",
      "candidate:1  1 udp 2122260223 10.0.0.1 50000 typ host",
      "candidate:1 1 udp 2122260223 10.0.0.1 50000 typ host ",
      "candidate:1 1 udp 2122260223 10.0.0.1 50000 TYP host",
      // Leading zeros: some parsers read 010 as octal 8, others refuse it.
      "candidate:1 1 udp 2122260223 010.0.0.1 50000 typ host",
      "candidate:1 1 udp 2122260223 172.016.0.1 50000 typ host",
      // Names other than a browser's mDNS name, zones, and embedded IPv4.
      "candidate:1 1 udp 2122260223 printer.local 50000 typ host",
      "candidate:1 1 udp 2122260223 fe80::1%en0 50000 typ host",
      "candidate:1 1 udp 2122260223 ::ffff:10.0.0.1 50000 typ host",
      "candidate:1 1 udp 2122260223 fd00::1::2 50000 typ host",
    ]) {
      expect(isLocalCandidate(candidate), JSON.stringify(candidate)).toBe(false);
    }
  });

  it("strip other candidates from a session description", () => {
    const sdp = [
      "v=0",
      `a=candidate:1 1 udp 2113937151 ${MDNS} 50000 typ host`,
      "a=candidate:2 1 udp 1677729535 203.0.113.9 50001 typ srflx raddr 0.0.0.0 rport 0",
      "a=Candidate:3 1 udp 2113937151 203.0.113.9 50002 typ host",
      "a=mid:0",
      "a=end-of-candidates",
      "",
    ].join("\r\n");
    expect(withLocalCandidatesOnly(sdp)).toBe(
      [
        "v=0",
        `a=candidate:1 1 udp 2113937151 ${MDNS} 50000 typ host`,
        "a=mid:0",
        "a=end-of-candidates",
        "",
      ].join("\r\n"),
    );
  });

  it("refuse a session description whose lines do not all end in CRLF", () => {
    const lines = ["v=0", "a=candidate:1 1 udp 2113937151 203.0.113.9 50000 typ host", ""];
    expect(withLocalCandidatesOnly(lines.join("\n"))).toBeNull();
    expect(withLocalCandidatesOnly(`v=0\r\na=mid:0\na=candidate:1\r\n`)).toBeNull();
    expect(withLocalCandidatesOnly(`v=0\ra=mid:0\r\n`)).toBeNull();
  });

  it("read the route in use the way each browser reports it", () => {
    const report = (entries: Record<string, unknown>[]) =>
      new Map(entries.map((entry) => [entry.id, entry])) as unknown as RTCStatsReport;
    const remote = { id: "R", type: "remote-candidate", address: "203.0.113.5" };
    // Standard: through the transport.
    expect(
      selectedRemoteAddress(
        report([
          { id: "T", type: "transport", selectedCandidatePairId: "P" },
          { id: "P", type: "candidate-pair", remoteCandidateId: "R" },
          remote,
        ]),
      ),
    ).toBe("203.0.113.5");
    // Firefox: a flag on the pair.
    expect(
      selectedRemoteAddress(
        report([
          { id: "P", type: "candidate-pair", selected: true, remoteCandidateId: "R" },
          remote,
        ]),
      ),
    ).toBe("203.0.113.5");
    // Otherwise the nominated pair that succeeded; older reports name the address `ip`.
    expect(
      selectedRemoteAddress(
        report([
          {
            id: "P",
            type: "candidate-pair",
            nominated: true,
            state: "succeeded",
            remoteCandidateId: "R",
          },
          { id: "R", type: "remote-candidate", ip: "10.0.0.2" },
        ]),
      ),
    ).toBe("10.0.0.2");
    expect(selectedRemoteAddress(report([remote]))).toBeNull();
  });

  it("judge a route by the plain IPv4 address in use, and trust the filter otherwise", async () => {
    const pc = (address: string | null, fails = false) =>
      ({
        getStats: () => {
          if (fails) return Promise.reject(new Error("no stats"));
          return Promise.resolve(
            new Map<string, Record<string, unknown>>([
              ["T", { id: "T", type: "transport", selectedCandidatePairId: "P" }],
              ["P", { id: "P", type: "candidate-pair", remoteCandidateId: "R" }],
              ["R", { id: "R", type: "remote-candidate", address }],
            ]),
          );
        },
      }) as unknown as RTCPeerConnection;
    expect(await routeIsLocal(pc("203.0.113.5"))).toBe(false);
    expect(await routeIsLocal(pc("192.168.1.9"))).toBe(true);
    expect(await routeIsLocal(pc(MDNS))).toBe(true);
    expect(await routeIsLocal(pc(null))).toBe(true);
    expect(await routeIsLocal(pc("2001:db8::7"))).toBe(true);
    expect(await routeIsLocal(pc(null, true))).toBe(true);
  });
});

describe("frames", () => {
  const id = "0123456789abcdef0123456789abcdef";

  it("cut a sealed chunk into frames and put it back together", () => {
    const sealed = randomBytes(50_000);
    const frames = chunkFrames(id, 7, sealed, 16 * 1024);
    expect(frames.length).toBe(4);
    expect(frames.every((frame) => frame.length <= 16 * 1024)).toBe(true);
    const assembler = new ChunkAssembler(() => 60_000);
    let result = null;
    for (const frame of frames) result = assembler.push(parseChunkFrame(frame)!);
    expect(result).toEqual({ id, index: 7, sealed });
  });

  it("refuse a chunk larger than its item allows, or one that starts inside another", () => {
    const big = chunkFrames(id, 0, randomBytes(3000), 1024);
    const small = new ChunkAssembler(() => 2000);
    expect(() => big.forEach((frame) => small.push(parseChunkFrame(frame)!))).toThrow();

    const assembler = new ChunkAssembler(() => 10_000);
    assembler.push(parseChunkFrame(chunkFrames(id, 0, randomBytes(3000), 1024)[0]!)!);
    const other = chunkFrames(id, 1, randomBytes(10), 1024)[0]!;
    expect(() => assembler.push(parseChunkFrame(other)!)).toThrow();
  });

  it("ignore what is not a frame or a control message", () => {
    expect(parseChunkFrame(new Uint8Array([2, 0, 0]))).toBeNull();
    expect(parseNoteFrame(new Uint8Array([1, 1, 1]))).toBeNull();
    expect(parseNoteFrame(new Uint8Array([2, 3, 1]))).toBeNull();
    expect(parseNoteFrame(new Uint8Array([2, 1, 2]))).toBeNull();
    expect(parseControl("{")).toBeNull();
    expect(parseControl(JSON.stringify({ t: "pull", id: "nope" }))).toBeNull();
    expect(parseControl(JSON.stringify({ t: "pull", id }))).toEqual({ t: "pull", id });
  });

  it("cut a sealed note message into frames and put it back together", () => {
    const sealed = randomBytes(40_000);
    const frames = noteFrames("update", sealed, 16 * 1024);
    expect(frames.length).toBe(3);
    const assembler = new NoteAssembler();
    let result = null;
    for (const frame of frames) result = assembler.push(parseNoteFrame(frame)!);
    expect(result).toEqual({ part: "update", sealed });
    // An empty message still travels, as one frame.
    expect(noteFrames("state", new Uint8Array(0), 1024)).toHaveLength(1);
  });

  it("refuse a note message that changes part halfway or grows past 1 MiB", () => {
    const assembler = new NoteAssembler();
    assembler.push(parseNoteFrame(noteFrames("update", randomBytes(3000), 1024)[0]!)!);
    const other = noteFrames("state", randomBytes(10), 1024)[0]!;
    expect(() => assembler.push(parseNoteFrame(other)!)).toThrow();

    const big = new NoteAssembler();
    const huge = noteFrames("update", noise(1024 * 1024 + 1), 64 * 1024);
    expect(() => huge.forEach((frame) => big.push(parseNoteFrame(frame)!))).toThrow();
  });
});

describe("sharing on the local network", () => {
  let sessionKey: SessionKey;
  let network: FakeNetwork;
  let relay: FakeRelay;

  beforeEach(async () => {
    sessionKey = await importSessionKey(generateSessionKeyBytes());
    network = new FakeNetwork();
    relay = new FakeRelay();
  });

  function device(label: string, key: SessionKey = sessionKey) {
    const connection = relay.connection();
    const lan = new LanSession({
      sessionKey: key,
      label,
      send: connection.send,
      onChange: () => undefined,
      createPeerConnection: network.create,
    });
    connection.bind(lan);
    return { lan, snap: (): LanSnapshot => lan.getSnapshot() };
  }

  async function connectedPair() {
    const a = device("Chrome · macOS");
    const b = device("Safari · iPhone");
    a.lan.enable();
    b.lan.enable();
    await waitFor(
      () =>
        a.snap().peers[0]?.state === "open" &&
        b.snap().peers[0]?.state === "open" &&
        a.snap().peers[0]?.label !== null &&
        b.snap().peers[0]?.label !== null,
    );
    return { a, b };
  }

  it("connects two devices with local candidates only, and no STUN or TURN server", async () => {
    const { a, b } = await connectedPair();
    expect(a.snap().peers[0]!.label).toBe("Safari · iPhone");
    expect(b.snap().peers[0]!.label).toBe("Chrome · macOS");
    expect(network.configs.every((config) => config.iceServers?.length === 0)).toBe(true);
    expect(network.addedCandidates.length).toBeGreaterThan(0);
    expect(network.addedCandidates.every((candidate) => candidate.includes(".local"))).toBe(true);
    for (const sdp of network.remoteSdps) {
      expect(sdp).not.toContain("203.0.113.9");
      expect(sdp).not.toContain("2001:db8::5");
    }
  });

  it("drops a connection whose route turns out to leave the local network", async () => {
    network.remoteAddress = "203.0.113.5";
    const a = device("Chrome · macOS");
    const b = device("Safari · iPhone");
    a.lan.enable();
    b.lan.enable();
    // The side that checks first fails the link; the other sees it close.
    const ended = (state: string | undefined) => state === "failed" || state === "closed";
    await waitFor(() => ended(a.snap().peers[0]?.state) && ended(b.snap().peers[0]?.state));
    await new Promise((resolve) => setTimeout(resolve, 50));
    // Nothing went over it: neither side learned the other's name, and it stays down.
    expect(a.snap().peers[0]!.label).toBeNull();
    expect(b.snap().peers[0]!.label).toBeNull();
    expect(a.snap().peers[0]!.state).not.toBe("open");
    expect(b.snap().peers[0]!.state).not.toBe("open");
  });

  it("keeps the view's note in step on both devices as either one types", async () => {
    const { a, b } = await connectedPair();
    a.lan.note.edit({ index: 0, remove: 0, insert: "xin chào từ máy A 👋" });
    await waitFor(() => b.lan.note.value() === "xin chào từ máy A 👋");

    // Both type at once, at either end: neither edit is lost.
    b.lan.note.edit({ index: 0, remove: 0, insert: "B: " });
    a.lan.note.edit({ index: a.lan.note.value().length, remove: 0, insert: " (A)" });
    await waitFor(
      () => a.lan.note.value() === b.lan.note.value() && a.lan.note.value().length > 25,
    );
    expect(a.lan.note.value()).toBe("B: xin chào từ máy A 👋 (A)");
    // What went over the connection was sealed: the text is not in the frames.
    expect(
      network.binaryPayloads.some((bytes) => new TextDecoder().decode(bytes).includes("xin chào")),
    ).toBe(false);
  });

  it("offers a file and delivers it byte for byte, in frames smaller than its chunks", async () => {
    const { a, b } = await connectedPair();
    const bytes = noise(2 * LAN_CHUNK_SIZE + 12_345);
    await a.lan.shareFile(new File([bytes], "ảnh kỳ nghỉ.jpg", { type: "image/jpeg" }));
    await waitFor(() => b.snap().incoming[0]?.state === "offered");
    expect(b.snap().incoming[0]).toMatchObject({ name: "ảnh kỳ nghỉ.jpg", size: bytes.length });

    const sink = new MemorySink();
    void b.lan.receive(b.snap().incoming[0]!.id, sink);
    await waitFor(() => b.snap().incoming[0]?.state === "done", 10_000);
    const received = new Uint8Array(await new Blob(sink.parts).arrayBuffer());
    expect(received).toEqual(bytes);
    expect(sink.closed).toBe(true);
    expect(Math.max(...network.binaryFrames)).toBeLessThanOrEqual(16 * 1024);
    await waitFor(() => Object.values(a.snap().outgoing[0]!.deliveries)[0]?.state === "done");
  });

  it("offers the copy of a stored file once, under its stored id, and settles the receive", async () => {
    const { a, b } = await connectedPair();
    const bytes = noise(LAN_CHUNK_SIZE + 999);
    const file = new File([bytes], "báo cáo.pdf", { type: "application/pdf" });
    const storedId = "ab".repeat(16);
    await a.lan.shareFile(file, storedId);
    // A second offer of the same stored file, as when its upload resumes, is not another copy.
    await a.lan.shareFile(file, storedId);
    await waitFor(() => b.lan.copiesOf(storedId).length > 0);
    expect(a.snap().outgoing).toHaveLength(1);
    expect(b.lan.copiesOf(storedId)[0]!.storedId).toBe(storedId);
    expect(b.lan.copiesOf("cd".repeat(16))).toEqual([]);

    const sink = new MemorySink();
    const progress: number[] = [];
    await b.lan.receive(b.lan.copiesOf(storedId)[0]!.id, sink, (received) =>
      progress.push(received),
    );
    expect(new Uint8Array(await new Blob(sink.parts).arrayBuffer())).toEqual(bytes);
    expect(progress.at(-1)).toBe(bytes.length);
    // Received: it is no longer there to take.
    expect(b.lan.copiesOf(storedId)).toEqual([]);
  });

  it("rejects a receive whose copy the sender takes back", async () => {
    const { a, b } = await connectedPair();
    const storedId = "ef".repeat(16);
    await a.lan.shareFile(new File([noise(3 * LAN_CHUNK_SIZE)], "lớn.bin"), storedId);
    await waitFor(() => b.lan.copiesOf(storedId).length > 0);
    const sink = new MemorySink();
    const receiving = b.lan.receive(b.lan.copiesOf(storedId)[0]!.id, sink);
    a.lan.withdrawCopy(storedId);
    await expect(receiving).rejects.toBeInstanceOf(TransferError);
    expect(sink.closed).toBe(false);
  });

  it("takes a stored file only from the device that uploaded it, not a forger's copy", async () => {
    const a = device("Uploader");
    const m = device("Forger");
    const b = device("Recipient");
    for (const one of [a, m, b]) one.lan.enable();
    await waitFor(() =>
      [a, m, b].every(
        (one) => one.snap().peers.filter((peer) => peer.state === "open").length === 2,
      ),
    );
    const storedId = "12".repeat(16);
    const genuine = noise(LAN_CHUNK_SIZE + 5);
    const forged = noise(genuine.length);
    // The forger holds the session key too: its copy has the same name and size, and opens.
    await m.lan.shareFile(new File([forged], "hợp đồng.pdf"), storedId);
    await a.lan.shareFile(new File([genuine], "hợp đồng.pdf"), storedId);
    await waitFor(() => b.lan.copiesOf(storedId).length === 2);

    const uploader = a.snap().self!;
    const asked: string[] = [];
    const isUploader = (peerId: string) => {
      asked.push(peerId);
      return Promise.resolve(peerId === uploader);
    };
    const record = { name: "hợp đồng.pdf", size: genuine.length };
    const copy = await pickNearbyCopy(b.lan.copiesOf(storedId), record, isUploader);
    expect(copy?.from).toBe(uploader);
    const sink = new MemorySink();
    await b.lan.receive(copy!.id, sink);
    expect(new Uint8Array(await new Blob(sink.parts).arrayBuffer())).toEqual(genuine);

    // With no word from the server that a copy is the uploader's, none is taken.
    const nobody = () => Promise.resolve(false);
    expect(await pickNearbyCopy(b.lan.copiesOf(storedId), record, nobody)).toBeNull();
    // A copy whose name or size differs from the stored record is never even asked about.
    asked.length = 0;
    expect(
      await pickNearbyCopy(b.lan.copiesOf(storedId), { ...record, size: 1 }, isUploader),
    ).toBeNull();
    expect(asked).toEqual([]);
  });

  it("does not let the sender run far ahead of a slow receiver", async () => {
    const { a, b } = await connectedPair();
    const size = 20 * LAN_CHUNK_SIZE;
    await a.lan.shareFile(new File([new Uint8Array(size)], "big.bin"));
    await waitFor(() => b.snap().incoming[0]?.state === "offered");

    const sink = new MemorySink();
    let release: () => void = () => undefined;
    sink.beforeWrite = () => new Promise<void>((resolve) => (release = resolve));
    void b.lan.receive(b.snap().incoming[0]!.id, sink);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const sent = Object.values(a.snap().outgoing[0]!.deliveries)[0]!.sentBytes;
    expect(sent).toBeGreaterThan(0);
    expect(sent).toBeLessThanOrEqual(9 * LAN_CHUNK_SIZE);

    b.lan.cancelReceive(b.snap().incoming[0]!.id);
    release();
    await waitFor(() => Object.values(a.snap().outgoing[0]!.deliveries)[0]?.state === "cancelled");
    expect(b.snap().incoming[0]!.state).toBe("cancelled");
    expect(sink.aborted).toBe(true);
  });

  it("keeps a file stopped that its receiver stops while a chunk is on its way", async () => {
    const { a, b } = await connectedPair();
    await a.lan.shareFile(new File([randomBytes(1000)], "draft.txt"));
    await waitFor(() => b.snap().incoming[0]?.state === "offered");
    const { id } = b.snap().incoming[0]!;
    const onTheWay: (() => void)[] = [];
    const peers = (a.lan as unknown as { peers: Map<string, { link: LanLink }> }).peers;
    for (const { link } of peers.values()) {
      link.sendBinary = () => new Promise<void>((resolve) => onTheWay.push(resolve));
    }
    void b.lan.receive(id, new MemorySink());
    await waitFor(() => onTheWay.length > 0);
    b.lan.cancelReceive(id);
    const state = () => Object.values(a.snap().outgoing[0]!.deliveries)[0]?.state;
    await waitFor(() => state() === "cancelled");
    for (const arrive of onTheWay) arrive();
    await new Promise((resolve) => setTimeout(resolve, 200)); // Longer than a snapshot takes.
    expect(state()).toBe("cancelled");
  });

  it("drops a peer that sends past the acknowledgement window", async () => {
    const { a, b } = await connectedPair();
    await a.lan.shareFile(new File([new Uint8Array(20 * LAN_CHUNK_SIZE)], "big.bin"));
    await waitFor(() => b.snap().incoming[0]?.state === "offered");
    const sink = new MemorySink();
    sink.beforeWrite = () => new Promise<void>(() => undefined); // A disk that never catches up.
    void b.lan.receive(b.snap().incoming[0]!.id, sink);
    await waitFor(() => (Object.values(a.snap().outgoing[0]!.deliveries)[0]?.sentBytes ?? 0) > 0);

    // A modified client ignores the window and keeps sending.
    const peers = (a.lan as unknown as { peers: Map<string, { link: LanLink }> }).peers;
    const link = [...peers.values()][0]!.link;
    for (let index = 0; index < 160; index++) await link.sendBinary(new Uint8Array(64 * 1024));

    await waitFor(() => b.snap().incoming[0]?.state === "failed");
    expect(b.snap().peers.every((peer) => peer.state !== "open")).toBe(true);
  });

  it("takes an offer back from devices that have not received it", async () => {
    const { a, b } = await connectedPair();
    await a.lan.shareFile(new File([randomBytes(1000)], "draft.txt"));
    await waitFor(() => b.snap().incoming[0]?.state === "offered");
    a.lan.withdraw(a.snap().outgoing[0]!.id);
    await waitFor(() => b.snap().incoming[0]?.state === "gone");
  });

  it("gives a device that connects later what was shared and written before", async () => {
    const a = device("A");
    a.lan.enable();
    await a.lan.shareFile(new File([randomBytes(100)], "đã gửi trước.txt"));
    a.lan.note.edit({ index: 0, remove: 0, insert: "đã viết trước" });
    const b = device("B");
    b.lan.note.edit({ index: 0, remove: 0, insert: "B viết lúc chưa nối. " });
    b.lan.enable();
    await waitFor(() => b.snap().incoming[0]?.name === "đã gửi trước.txt");
    // Each gets what the other wrote before they met.
    await waitFor(
      () => a.lan.note.value() === b.lan.note.value() && a.lan.note.value().includes("B viết"),
    );
    expect(a.lan.note.value()).toContain("đã viết trước");
  });

  it("passes edits on between devices that could not connect to each other", async () => {
    const a = device("A");
    const b = device("B");
    const c = device("C");
    // B and C never connect; both connect to A.
    relay.blocked = (one, two) => [one, two].includes(b.lan) && [one, two].includes(c.lan);
    for (const each of [a, b, c]) each.lan.enable();
    await waitFor(
      () =>
        a.snap().peers.filter((peer) => peer.state === "open").length === 2 &&
        b.snap().peers.some((peer) => peer.state === "open") &&
        c.snap().peers.some((peer) => peer.state === "open"),
      5000,
    );
    b.lan.note.edit({ index: 0, remove: 0, insert: "từ B tới C qua A" });
    await waitFor(() => c.lan.note.value() === "từ B tới C qua A");
  });

  it("reports a connection that cannot open, and connects when tried again", async () => {
    network.reachable = false;
    const a = device("A");
    const b = device("B");
    a.lan.enable();
    b.lan.enable();
    await waitFor(
      () => a.snap().peers[0]?.state === "failed" && b.snap().peers[0]?.state === "failed",
    );

    network.reachable = true;
    b.lan.retry(b.snap().peers[0]!.id);
    await waitFor(() => a.snap().peers[0]?.state === "open" && b.snap().peers[0]?.state === "open");
  });

  it("never opens anything sealed with another session's key", async () => {
    const a = device("A");
    const stranger = device("Stranger", await importSessionKey(generateSessionKeyBytes()));
    a.lan.enable();
    stranger.lan.enable();
    // They see each other in the view, but their signalling cannot be opened: no connection opens.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(a.snap().peers.every((peer) => peer.state !== "open")).toBe(true);
    expect(network.addedCandidates).toEqual([]);
  });

  it("closes every connection on leaving the view, keeping the note", async () => {
    const { a, b } = await connectedPair();
    a.lan.note.edit({ index: 0, remove: 0, insert: "giữ lại" });
    await waitFor(() => b.lan.note.value() === "giữ lại");
    b.lan.disable();
    await waitFor(() => a.snap().peers.length === 0 && b.snap().peers.length === 0);
    expect(b.lan.note.value()).toBe("giữ lại");
  });
});
