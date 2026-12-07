import type { LanEvent, SessionEvent, SignalEvent } from "@onesend/shared/contract";
import { routes } from "@onesend/shared/contract";
import { randomBytes, toBase64Url } from "@onesend/shared/protocol";
import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MAX_P2P_DEVICES } from "../../src/service/p2p.object";
import type { Stream } from "../helpers";
import { errorCode, streamOf } from "../helpers";

const ORIGIN = "https://onesend.test";

const isLan = (event: SessionEvent): event is LanEvent => event.type === "lan";
const isSignal = (event: SessionEvent): event is SignalEvent => event.type === "signal";
const message = () => toBase64Url(randomBytes(120));

/** Asks for P2P mode's stream from an address; each test uses networks of its own. */
function connect(ip: string, origin?: string): Promise<Response> {
  const headers = new Headers({ upgrade: "websocket", "cf-connecting-ip": ip });
  if (origin) headers.set("origin", origin);
  return exports.default.fetch(new Request(`${ORIGIN}${routes.p2pLive()}`, { headers }));
}

/** A device in P2P mode, with the id the server gave it. */
async function enter(ip: string): Promise<{ stream: Stream; id: string }> {
  const stream = streamOf(await connect(ip));
  const { self } = await stream.next(isLan);
  return { stream, id: self! };
}

describe("P2P mode's stream", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tells the devices of a network who else is there, as they come and go", async () => {
    const ip = "203.0.113.10";
    const one = streamOf(await connect(ip));
    const first = await one.next(isLan);
    expect(first).toEqual({
      type: "lan",
      self: expect.stringMatching(/^[0-9a-f]{32}$/) as string,
      peers: [],
    });

    const two = await enter(ip);
    expect(two.id).not.toBe(first.self);
    expect(await one.next(isLan)).toEqual({ type: "lan", self: first.self, peers: [two.id] });

    two.stream.close();
    expect(await one.next(isLan)).toEqual({ type: "lan", self: first.self, peers: [] });
    one.close();
  });

  it("puts an IPv6 device with the others of its /64, whatever its own address", async () => {
    const one = await enter("2001:db8:5:6:aaaa::1");
    const two = streamOf(await connect("2001:db8:5:6:bbbb::2"));
    expect((await two.next(isLan)).peers).toEqual([one.id]);
    one.stream.close();
    two.close();
  });

  it("passes a message to the device it names, unread and to no other", async () => {
    const ip = "203.0.113.11";
    const [one, two, three] = [await enter(ip), await enter(ip), await enter(ip)];

    const data = message();
    one.stream.send({ type: "signal", to: two.id, data });
    expect(await two.stream.next(isSignal)).toEqual({ type: "signal", from: one.id, data });
    expect(await one.stream.quiet(isSignal)).toBe(true);
    expect(await three.stream.quiet(isSignal)).toBe(true);

    // What is not a message for a device is ignored, and the stream stays open.
    for (const junk of ["not json", "{}", '{"type":"signal","to":"x","data":"!"}']) {
      one.stream.send(junk);
    }
    one.stream.send({ type: "lan", on: false });
    one.stream.send({ type: "signal", to: two.id, data });
    expect(await two.stream.next(isSignal)).toMatchObject({ from: one.id });
    for (const device of [one, two, three]) device.stream.close();
  });

  it("keeps networks apart", async () => {
    const here = await enter("203.0.113.12");
    const there = await enter("203.0.113.13");
    here.stream.send({ type: "signal", to: there.id, data: message() });
    expect(await there.stream.quiet(isSignal)).toBe(true);
    expect(await here.stream.quiet(isLan)).toBe(true);
    here.stream.close();
    there.stream.close();
  });

  it("stops passing on a device's messages once it has sent too many", async () => {
    const ip = "203.0.113.14";
    const [one, two] = [await enter(ip), await enter(ip)];
    for (let i = 0; i < 121; i++) one.stream.send({ type: "signal", to: two.id, data: message() });
    for (let i = 0; i < 120; i++) await two.stream.next(isSignal);
    expect(await two.stream.quiet(isSignal)).toBe(true);
    one.stream.close();
    two.stream.close();
  });

  it("takes a limited number of devices of one network", async () => {
    const ip = "203.0.113.15";
    const devices = [];
    for (let i = 0; i < MAX_P2P_DEVICES; i++) devices.push(await enter(ip));
    expect((await connect(ip)).status).toBe(429);
    for (const { stream } of devices) stream.close();
  });

  it("lets go of a device it has not heard from for minutes", async () => {
    const ip = "203.0.113.17";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() - 3 * 60 * 1000);
    const [silent, alive] = [await enter(ip), await enter(ip)];
    vi.useRealTimers();
    alive.stream.send("ping");
    expect(await alive.stream.quiet(isSignal, 100)).toBe(true);

    const late = streamOf(await connect(ip));
    expect((await late.next(isLan)).peers).toEqual([alive.id]);
    expect(await silent.stream.closedBy()).toBe(1001);
    alive.stream.close();
    late.close();
  });

  it("refuses a stream that a page of another site opens", async () => {
    const foreign = await connect("203.0.113.16", "https://example.com");
    expect(foreign.status).toBe(400);
    expect(await errorCode(foreign)).toBe("BAD_REQUEST");
    streamOf(await connect("203.0.113.16", ORIGIN)).close();
  });

  it("answers a plain request with 426", async () => {
    const response = await exports.default.fetch(new Request(`${ORIGIN}${routes.p2pLive()}`));
    expect(response.status).toBe(426);
  });
});
