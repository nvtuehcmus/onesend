import type { LanEvent, SignalEvent, StreamMessage } from "@onesend/shared/contract";
import { randomBytes, toHex } from "@onesend/shared/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { P2pSnapshot } from "../p2p/p2p";
import { P2p } from "../p2p/p2p";
import { MemorySink } from "./fake-server";
import { FakeNetwork } from "./fake-webrtc";

async function waitFor(test: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!test()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** The server's part, as the P2pObject plays it: who is here, and passing messages on. */
class FakeRoom {
  readonly here = new Map<string, (event: LanEvent | SignalEvent) => void>();

  join(onEvent: (event: LanEvent | SignalEvent) => void) {
    let id = "";
    const enter = () => {
      id = toHex(randomBytes(16));
      this.here.set(id, onEvent);
      this.announce();
    };
    const stop = () => {
      if (this.here.delete(id)) this.announce();
    };
    setTimeout(enter, 0);
    const send = (message: StreamMessage) => {
      if (message.type !== "signal") return;
      const event: SignalEvent = { type: "signal", from: id, data: message.data };
      setTimeout(() => this.here.get(message.to)?.(event), 0);
    };
    /** The connection to the server drops and is made again. */
    const reconnect = () => {
      stop();
      enter();
    };
    return { send, stop, reconnect };
  }

  private announce(): void {
    const ids = [...this.here.keys()];
    for (const [self, onEvent] of this.here) {
      onEvent({ type: "lan", self, peers: ids.filter((id) => id !== self) });
    }
  }
}

describe("P2P mode", () => {
  let network: FakeNetwork;
  let room: FakeRoom;
  const open: P2p[] = [];

  beforeEach(() => {
    network = new FakeNetwork();
    room = new FakeRoom();
  });

  afterEach(() => {
    for (const p2p of open.splice(0)) p2p.close();
    vi.useRealTimers();
  });

  /** A device in P2P mode; `now` is what its page shows. */
  function device(name: string) {
    let stream: ReturnType<FakeRoom["join"]> | null = null;
    const state: { now: P2pSnapshot } = { now: { devices: [], unreachable: 0, connection: null } };
    const p2p = new P2p({
      name,
      label: `${name}'s browser`,
      openStream: (onEvent) => (stream = room.join(onEvent)),
      onChange: (snapshot) => (state.now = snapshot),
      createPeerConnection: network.create,
    });
    open.push(p2p);
    const names = () => state.now.devices.map((other) => other.name).sort();
    const other = (wanted: string) => state.now.devices.find((found) => found.name === wanted);
    return {
      p2p,
      names,
      /** Where it stands with another device. */
      request: (wanted: string) => other(wanted)?.request,
      connect: (wanted: string) => p2p.connect(other(wanted)?.id ?? ""),
      decline: (wanted: string) => p2p.decline(other(wanted)?.id ?? ""),
      reconnect: () => stream?.reconnect(),
      state,
      /** Its connection, which the test knows it has. */
      connection: () => state.now.connection!,
    };
  }

  /** Two devices that have found each other. */
  async function pair() {
    const cat = device("Cat");
    const fox = device("Fox");
    await waitFor(() => cat.names().length === 1 && fox.names().length === 1);
    return { cat, fox };
  }

  /** Two devices that are connected. */
  async function connectedPair() {
    const { cat, fox } = await pair();
    cat.connect("Fox");
    await waitFor(() => fox.request("Cat") === "received");
    fox.connect("Cat");
    for (const one of [cat, fox]) {
      await waitFor(() => one.state.now.connection?.view.peers[0]?.state === "open");
    }
    return { cat, fox };
  }

  it("finds the devices of the network, with their names", async () => {
    const { cat, fox } = await pair();
    expect(cat.state.now.devices).toMatchObject([
      { name: "Fox", label: "Fox's browser", request: "none" },
    ]);
    const owl = device("Owl");
    await waitFor(() => owl.names().length === 2 && cat.names().length === 2);
    expect(fox.names()).toEqual(["Cat", "Owl"]);
    owl.p2p.close();
    await waitFor(() => cat.names().length === 1 && fox.names().length === 1);
  });

  it("asks before it connects, and then sends files and text", async () => {
    const { cat, fox } = await pair();
    cat.connect("Fox");
    expect(cat.request("Fox")).toBe("sent");
    await waitFor(() => fox.request("Cat") === "received");
    expect(fox.state.now.connection).toBeNull();

    fox.connect("Cat");
    await waitFor(() => cat.state.now.connection !== null);
    expect(cat.connection().device.name).toBe("Fox");
    expect(fox.connection().device.name).toBe("Cat");

    const bytes = randomBytes(60_000);
    await cat.connection().lan.shareFile(new File([bytes], "photo.jpg"));
    await waitFor(() => fox.connection().view.incoming[0]?.state === "offered");
    const sink = new MemorySink();
    await fox.connection().lan.receive(fox.connection().view.incoming[0]!.id, sink);
    expect(sink.bytes()).toEqual(bytes);

    fox.connection().lan.note.edit({ index: 0, remove: 0, insert: "got it" });
    await waitFor(() => cat.connection().lan.note.value() === "got it");
  });

  it("leaves the others once it is connected", async () => {
    const { cat, fox } = await pair();
    const owl = device("Owl");
    await waitFor(() => owl.names().length === 2);
    cat.connect("Fox");
    await waitFor(() => fox.request("Cat") === "received");
    fox.connect("Cat");
    await waitFor(() => owl.names().length === 0);
    expect(room.here.size).toBe(1);
    expect(owl.state.now.unreachable).toBe(0);
  });

  it("connects two devices that ask each other at the same time", async () => {
    const { cat, fox } = await pair();
    cat.connect("Fox");
    fox.connect("Cat");
    for (const one of [cat, fox]) {
      await waitFor(() => one.state.now.connection?.view.peers[0]?.state === "open");
    }
  });

  it("does not connect when the other person declines", async () => {
    const { cat, fox } = await pair();
    cat.connect("Fox");
    await waitFor(() => fox.request("Cat") === "received");
    fox.decline("Cat");
    await waitFor(() => cat.request("Fox") === "refused");
    expect(fox.request("Cat")).toBe("none");
    expect(fox.state.now.connection).toBeNull();

    // The one who declined may change its mind.
    fox.connect("Cat");
    await waitFor(() => cat.request("Fox") === "received");
    cat.connect("Fox");
    await waitFor(() => fox.state.now.connection !== null && cat.state.now.connection !== null);
  });

  it("takes a request back", async () => {
    const { cat, fox } = await pair();
    cat.connect("Fox");
    await waitFor(() => fox.request("Cat") === "received");
    cat.decline("Fox");
    expect(cat.request("Fox")).toBe("none");
    await waitFor(() => fox.request("Cat") === "none");
  });

  it("ends when a request is taken back just as it is accepted", async () => {
    const { cat, fox } = await pair();
    cat.connect("Fox");
    await waitFor(() => fox.request("Cat") === "received");
    cat.decline("Fox");
    fox.connect("Cat");
    await waitFor(() => fox.state.now.connection?.over === true);
    await waitFor(() => cat.names().length === 0);
    expect(cat.state.now.connection).toBeNull();
  });

  it("says when the other device is gone, and keeps what it sent", async () => {
    const { cat, fox } = await connectedPair();
    cat.connection().lan.note.edit({ index: 0, remove: 0, insert: "keep this" });
    await cat.connection().lan.shareFile(new File([randomBytes(10)], "a.bin"));
    await waitFor(() => fox.connection().view.incoming.length === 1);
    await waitFor(() => fox.connection().lan.note.value() === "keep this");

    cat.p2p.close();
    await waitFor(() => fox.connection().over);
    expect(fox.connection().lan.note.value()).toBe("keep this");
    expect(fox.connection().view.incoming[0]?.state).toBe("gone");
    expect(fox.connection().view.peers).toEqual([]);
  });

  it("lets a file be turned down", async () => {
    const { cat, fox } = await connectedPair();
    await cat.connection().lan.shareFile(new File([randomBytes(10)], "a.bin"));
    await waitFor(() => fox.connection().view.incoming.length === 1);
    fox.connection().lan.dismiss(fox.connection().view.incoming[0]!.id);
    expect(fox.connection().view.incoming).toEqual([]);
    await waitFor(() => {
      const deliveries = Object.values(cat.connection().view.outgoing[0]?.deliveries ?? {});
      return deliveries[0]?.state === "cancelled";
    });
  });

  it("does not show a device it cannot reach, but counts it", async () => {
    network.reachable = false;
    const cat = device("Cat");
    const fox = device("Fox");
    await waitFor(() => cat.state.now.unreachable === 1 && fox.state.now.unreachable === 1);
    expect(cat.names()).toEqual([]);
    fox.p2p.close();
    await waitFor(() => cat.state.now.unreachable === 0);
  });

  it("keeps trying a device it cannot reach", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    network.reachable = false;
    const cat = device("Cat");
    const fox = device("Fox");
    await waitFor(() => cat.state.now.unreachable === 1 && fox.state.now.unreachable === 1);
    network.reachable = true;
    vi.advanceTimersByTime(5000);
    await waitFor(() => cat.names().length === 1 && fox.names().length === 1);
    expect([cat.state.now.unreachable, fox.state.now.unreachable]).toEqual([0, 0]);
  });

  it("finds a device again whose link broke", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const { cat, fox } = await pair();
    network.cut();
    // One of the two has noticed.
    await waitFor(() => cat.names().length + fox.names().length === 1);
    vi.advanceTimersByTime(5000);
    await waitFor(() => cat.names().length === 1 && fox.names().length === 1);
    await waitFor(() => {
      cat.connect("Fox");
      return fox.request("Cat") === "received";
    });
  });

  it("starts over when the stream is opened again", async () => {
    const { cat, fox } = await pair();
    const before = cat.state.now.devices[0]!.id;
    fox.reconnect();
    await waitFor(() => cat.names().length === 1 && cat.state.now.devices[0]!.id !== before);
    await waitFor(() => fox.names().length === 1);
  });

  it("shows no name as it came", async () => {
    const cat = device("Cat");
    device("‮evil\u0000 name that goes on and on and on");
    await waitFor(() => cat.names().length === 1);
    expect(cat.names()[0]).toBe("evil name that goes ");
  });
});
