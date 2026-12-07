import type { LanEvent, SessionEvent, SignalEvent } from "@onesend/shared/contract";
import { routes } from "@onesend/shared/contract";
import { randomBytes, toBase64Url } from "@onesend/shared/protocol";
import { describe, expect, it } from "vitest";

import type { Stream } from "../helpers";
import { call, createSession, dataOf, declareFile, errorCode, join, openStream } from "../helpers";

const isLan = (event: SessionEvent): event is LanEvent => event.type === "lan";
const isSignal = (event: SessionEvent): event is SignalEvent => event.type === "signal";
const sealed = () => toBase64Url(randomBytes(120));

/** Joins the view and returns this connection's id. */
async function enter(stream: Stream): Promise<string> {
  stream.send({ type: "lan", on: true });
  const event = await stream.next((e): e is LanEvent => isLan(e) && e.self !== null);
  return event.self!;
}

describe("the local-network view", () => {
  it("tells every connection who is in it, as connections join and leave", async () => {
    const session = await createSession();
    const a = await openStream(session.code, session.owner);
    const b = await openStream(session.code, await join(session));
    // On connecting, each learns the view is empty.
    expect(await a.next(isLan)).toEqual({ type: "lan", self: null, peers: [] });
    expect(await b.next(isLan)).toEqual({ type: "lan", self: null, peers: [] });

    const aId = await enter(a);
    expect(aId).toMatch(/^[0-9a-f]{32}$/);
    // Not in the view, B still sees that someone waits there.
    expect(await b.next(isLan)).toEqual({ type: "lan", self: null, peers: [aId] });

    const bId = await enter(b);
    expect(await a.next(isLan)).toEqual({ type: "lan", self: aId, peers: [bId] });

    a.send({ type: "lan", on: false });
    expect(await b.next(isLan)).toEqual({ type: "lan", self: bId, peers: [] });

    // Closing the connection also takes it out of the view.
    const aAgain = await enter(a);
    expect(await b.next(isLan)).toEqual({ type: "lan", self: bId, peers: [aAgain] });
    a.close();
    expect(await b.next(isLan)).toEqual({ type: "lan", self: bId, peers: [] });
    b.close();
  });

  it("passes a sealed message to the connection it names, unread", async () => {
    const session = await createSession();
    const a = await openStream(session.code, session.owner);
    const b = await openStream(session.code, await join(session));
    const aId = await enter(a);
    const bId = await enter(b);

    const data = sealed();
    a.send({ type: "signal", to: bId, data });
    expect(await b.next(isSignal)).toEqual({ type: "signal", from: aId, data });
    // Never echoed to the sender.
    expect(await a.quiet(isSignal)).toBe(true);
    a.close();
    b.close();
  });

  it("passes nothing between sessions, from outside the view, or to oneself", async () => {
    const one = await createSession();
    const other = await createSession();
    const a = await openStream(one.code, one.owner);
    const b = await openStream(one.code, await join(one));
    const stranger = await openStream(other.code, other.owner);
    await enter(a);
    const bId = await enter(b);
    const strangerId = await enter(stranger);

    // To a connection of another session: nobody receives it.
    a.send({ type: "signal", to: strangerId, data: sealed() });
    expect(await stranger.quiet(isSignal)).toBe(true);

    // From another session to a connection of this one: nobody receives it.
    stranger.send({ type: "signal", to: bId, data: sealed() });
    expect(await b.quiet(isSignal)).toBe(true);

    // From a connection that left the view.
    a.send({ type: "lan", on: false });
    await b.next((e): e is LanEvent => isLan(e) && e.peers.length === 0);
    a.send({ type: "signal", to: bId, data: sealed() });
    expect(await b.quiet(isSignal)).toBe(true);

    // Malformed messages are ignored and do not close the stream.
    for (const junk of ["not json", '{"type":"signal","to":"x","data":"!"}', "{}"]) b.send(junk);
    b.send({ type: "signal", to: bId, data: sealed() });
    expect(await b.quiet(isSignal)).toBe(true);
    b.send({ type: "lan", on: true });
    expect((await b.next(isLan)).self).toBe(bId);

    for (const stream of [a, b, stranger]) stream.close();
  });

  it("stops a member of a locked session from signalling", async () => {
    const session = await createSession();
    const owner = await openStream(session.code, session.owner);
    const member = await openStream(session.code, await join(session));
    const ownerId = await enter(owner);
    const memberId = await enter(member);
    await owner.next((e): e is LanEvent => isLan(e) && e.peers.includes(memberId));

    expect((await call("POST", routes.lock(session.code), { ticket: session.owner })).status).toBe(
      200,
    );
    member.send({ type: "signal", to: ownerId, data: sealed() });
    // The member is taken out of the view instead.
    expect(await owner.next((e): e is LanEvent => isLan(e) && e.peers.length === 0)).toEqual({
      type: "lan",
      self: ownerId,
      peers: [],
    });
    expect(await owner.quiet(isSignal)).toBe(true);
    owner.close();
    member.close();
  });

  it("takes a silent member out of the view the moment the session is locked", async () => {
    const session = await createSession();
    const owner = await openStream(session.code, session.owner);
    const member = await openStream(session.code, await join(session));
    const ownerId = await enter(owner);
    const memberId = await enter(member);
    await owner.next((e): e is LanEvent => isLan(e) && e.peers.includes(memberId));

    expect((await call("POST", routes.lock(session.code), { ticket: session.owner })).status).toBe(
      200,
    );
    // Without the member sending anything, both learn that it left the view.
    expect(await owner.next((e): e is LanEvent => isLan(e) && e.peers.length === 0)).toEqual({
      type: "lan",
      self: ownerId,
      peers: [],
    });
    expect(await member.next((e): e is LanEvent => isLan(e) && e.self === null)).toEqual({
      type: "lan",
      self: null,
      peers: [ownerId],
    });
    // The owner's signals no longer reach it, and it cannot come back while locked.
    owner.send({ type: "signal", to: memberId, data: sealed() });
    expect(await member.quiet(isSignal)).toBe(true);
    member.send({ type: "lan", on: true });
    expect(await owner.quiet((e) => isLan(e) && e.peers.length > 0)).toBe(true);
    owner.close();
    member.close();
  });

  it("keeps a few streams per device, closing the oldest to make room", async () => {
    const session = await createSession();
    const streams: Stream[] = [];
    for (let index = 0; index < 9; index++) {
      streams.push(await openStream(session.code, session.owner));
    }
    expect(await streams[0]!.closedBy()).toBe(1008);
    for (const stream of streams.slice(1)) expect(await stream.closedBy(50)).toBeNull();
    for (const stream of streams) stream.close();
  });

  it("ignores a connection that joins and leaves the view without end", async () => {
    const session = await createSession();
    const a = await openStream(session.code, session.owner);
    const b = await openStream(session.code, await join(session));
    await enter(b);
    // Each toggle is told to every connection; past the budget, toggles are ignored.
    for (let index = 0; index < 130; index++) a.send({ type: "lan", on: index % 2 === 0 });
    let told = 0;
    while (!(await b.quiet(isLan, 400))) told++;
    expect(told).toBeGreaterThan(0);
    expect(told).toBeLessThanOrEqual(30);
    a.close();
    b.close();
  });

  it("limits how many messages one connection may pass in a minute", async () => {
    const session = await createSession();
    const a = await openStream(session.code, session.owner);
    const b = await openStream(session.code, await join(session));
    await enter(a);
    const bId = await enter(b);

    for (let index = 0; index < 125; index++) {
      a.send({
        type: "signal",
        to: bId,
        data: toBase64Url(new TextEncoder().encode(String(index))),
      });
    }
    let received = 0;
    while (!(await b.quiet(isSignal, 400))) received++;
    expect(received).toBe(120);
    a.close();
    b.close();
  });

  it("says whether a connection belongs to the device that uploaded a file", async () => {
    const session = await createSession({ open: true });
    const memberTicket = await join(session);
    const uploader = await openStream(session.code, session.owner);
    const member = await openStream(session.code, memberTicket);
    const uploaderId = await enter(uploader);
    const memberId = await enter(member);
    const file = await declareFile(session.code, session.owner, 1000);

    const ask = (peerId: string, fileId = file.fileId) =>
      call("GET", routes.source(session.code, fileId, peerId), { ticket: memberTicket });
    expect(await dataOf(await ask(uploaderId))).toEqual({ uploader: true });
    // Any other connection, the asker's own included, is not the file's source.
    expect(await dataOf(await ask(memberId))).toEqual({ uploader: false });
    expect(await dataOf(await ask("ab".repeat(16)))).toEqual({ uploader: false });
    // Once the uploader leaves the view, it is no longer there to take the copy from.
    uploader.send({ type: "lan", on: false });
    await member.next((e): e is LanEvent => isLan(e) && e.peers.length === 0);
    expect(await dataOf(await ask(uploaderId))).toEqual({ uploader: false });

    const malformed = await ask("not-a-peer");
    expect(malformed.status).toBe(400);
    const unknownFile = await ask(memberId, "cd".repeat(16));
    expect(unknownFile.status).toBe(404);
    expect(await errorCode(unknownFile)).toBe("NOT_FOUND");
    const stranger = await call("GET", routes.source(session.code, file.fileId, uploaderId));
    expect(stranger.status).toBe(401);
    uploader.close();
    member.close();
  });
});
