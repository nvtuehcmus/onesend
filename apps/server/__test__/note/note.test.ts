/**
 * The shared note through the Worker: stored and passed on unread, written by
 * any device that may write, kept small by snapshots, and gone with the session.
 */
import { blobKeys } from "../../src/shared/provider/blob-store";
import type {
  NoteEvent,
  NoteResponse,
  NoteWriteResponse,
  SessionEvent,
} from "@onesend/shared/contract";
import { NOTE_COVERS_HEADER, routes } from "@onesend/shared/contract";
import { MAX_SEALED_NOTE_BYTES, toBase64Url } from "@onesend/shared/protocol";
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  call,
  createSession,
  dataOf,
  errorCode,
  join,
  openStream,
  sessionUid,
  storedKeys,
  view,
} from "../helpers";
import { drainPurges } from "../purges";

/** The smallest sealed note message: one padded block with version, nonce and tag. */
const SMALLEST = 1 + 12 + 256 + 16;

afterEach(() => {
  vi.useRealTimers();
});

let counter = 0;

/** Stand-in for a sealed note message: the server never opens one, so only the size matters. */
function sealed(size = SMALLEST): Uint8Array {
  counter += 1;
  return Uint8Array.from({ length: size }, (_, i) => (i * 31 + counter) & 0xff);
}

function write(code: string, ticket: string, data: Uint8Array): Promise<Response> {
  return call("POST", routes.note(code), { ticket, body: data });
}

function snapshot(code: string, ticket: string, covers: number | string, data = sealed()) {
  return call("POST", routes.noteSnapshot(code), {
    ticket,
    body: data,
    headers: { [NOTE_COVERS_HEADER]: String(covers) },
  });
}

async function read(code: string, ticket: string): Promise<NoteResponse> {
  const response = await call("GET", routes.note(code), { ticket });
  if (response.status !== 200) throw new Error(`the note was not read: ${response.status}`);
  return dataOf<NoteResponse>(response);
}

const isNote = (event: SessionEvent): event is NoteEvent => event.type === "note";

describe("the shared note", () => {
  it("starts empty, then keeps every sealed edit in the order it was accepted", async () => {
    const session = await createSession();
    expect(await read(session.code, session.owner)).toEqual({ last: 0, entries: [] });
    expect((await view(session.code, session.owner)).noteLast).toBe(0);

    const member = await join(session);
    const edits = [sealed(), sealed(SMALLEST + 256), sealed()];
    const tickets = [session.owner, member, session.owner];
    for (const [index, data] of edits.entries()) {
      const response = await write(session.code, tickets[index]!, data);
      expect(response.status).toBe(201);
      expect(await dataOf<NoteWriteResponse>(response)).toEqual({ seq: index + 1, compact: false });
    }

    const note = await read(session.code, member);
    expect(note.last).toBe(3);
    expect(note.entries).toEqual(
      edits.map((data, index) => ({ seq: index + 1, data: toBase64Url(data) })),
    );
    expect((await view(session.code, member)).noteLast).toBe(3);
  });

  it("passes each edit to every device of the session, the writer's included", async () => {
    const session = await createSession();
    const member = await join(session);
    const ownerStream = await openStream(session.code, session.owner);
    const memberStream = await openStream(session.code, member);

    const data = sealed();
    expect((await write(session.code, member, data)).status).toBe(201);
    const expected = { type: "note", seq: 1, data: toBase64Url(data) };
    expect(await ownerStream.next(isNote)).toEqual(expected);
    expect(await memberStream.next(isNote)).toEqual(expected);
    ownerStream.close();
    memberStream.close();
  });

  it("stores entries under the session's prefix, so they go with the session", async () => {
    const session = await createSession();
    await write(session.code, session.owner, sealed());
    const uid = await sessionUid(session.code);
    const keys = await storedKeys(`${blobKeys.session(uid)}_note/`);
    expect(keys).toHaveLength(1);

    await call("DELETE", routes.session(session.code), { ticket: session.owner });
    await runDurableObjectAlarm(env.SESSIONS.getByName(session.code));
    await drainPurges();
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
  });

  it("refuses what cannot be a sealed note message", async () => {
    const session = await createSession();
    const tooSmall = await write(session.code, session.owner, sealed(SMALLEST - 1));
    expect(tooSmall.status).toBe(400);
    const tooLarge = await write(session.code, session.owner, sealed(MAX_SEALED_NOTE_BYTES + 1));
    expect(tooLarge.status).toBe(413);
    const noBody = await call("POST", routes.note(session.code), { ticket: session.owner });
    expect(noBody.status).toBe(400);
    const outsider = await write(session.code, "not-a-ticket", sealed());
    expect(outsider.status).toBe(401);
  });

  it("is closed to members while the session is locked, and their streams hear nothing", async () => {
    const session = await createSession();
    const member = await join(session);
    const memberStream = await openStream(session.code, member);
    const ownerStream = await openStream(session.code, session.owner);
    await call("POST", routes.lock(session.code), { ticket: session.owner });

    const refused = await write(session.code, member, sealed());
    expect(refused.status).toBe(423);
    expect(await errorCode(refused)).toBe("SESSION_LOCKED");
    expect((await call("GET", routes.note(session.code), { ticket: member })).status).toBe(423);

    expect((await write(session.code, session.owner, sealed())).status).toBe(201);
    expect(await ownerStream.next(isNote)).toMatchObject({ seq: 1 });
    expect(await memberStream.quiet(isNote)).toBe(true);

    await call("POST", routes.unlock(session.code), { ticket: session.owner });
    expect((await read(session.code, member)).last).toBe(1);
    memberStream.close();
    ownerStream.close();
  });

  it("asks for a snapshot once edits pile up; the snapshot replaces what it merges", async () => {
    const session = await createSession();
    // One device may write 60 entries in ten seconds; two share the work.
    const member = await join(session);
    for (let index = 0; index < 64; index++) {
      let ticket = member;
      if (index % 2 === 0) ticket = session.owner;
      const result = await write(session.code, ticket, sealed());
      expect(result.status).toBe(201);
      expect((await dataOf<NoteWriteResponse>(result)).compact).toBe(index === 63);
    }

    const stream = await openStream(session.code, member);
    const merged = sealed(SMALLEST + 512);
    const stored = await snapshot(session.code, session.owner, 64, merged);
    expect(stored.status).toBe(201);
    expect(await dataOf<NoteWriteResponse>(stored)).toEqual({ seq: 65, compact: false });
    // Devices hear that a snapshot was stored, without its bytes: they already have what it merges.
    expect(await stream.next(isNote)).toEqual({ type: "note", seq: 65, data: null });
    stream.close();

    const note = await read(session.code, member);
    expect(note).toEqual({ last: 65, entries: [{ seq: 65, data: toBase64Url(merged) }] });

    // Replaced entries stay readable for two minutes; then the alarm hands
    // them to the purge queue, whose consumer deletes them.
    const uid = await sessionUid(session.code);
    const prefix = `${blobKeys.session(uid)}_note/`;
    expect(await storedKeys(prefix)).toHaveLength(65);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 3 * 60 * 1000);
    expect(await runDurableObjectAlarm(env.SESSIONS.getByName(session.code))).toBe(true);
    expect(await storedKeys(prefix)).toHaveLength(65);
    expect(await drainPurges()).toEqual([]);
    expect(await storedKeys(prefix)).toHaveLength(1);
  });

  it("keeps edits that arrive after the entries a snapshot merges", async () => {
    const session = await createSession();
    for (let index = 0; index < 3; index++) await write(session.code, session.owner, sealed());
    const late = sealed();
    await write(session.code, session.owner, late);

    const merged = sealed();
    expect((await snapshot(session.code, session.owner, 3, merged)).status).toBe(201);
    const note = await read(session.code, session.owner);
    expect(note.last).toBe(5);
    expect(note.entries).toEqual([
      { seq: 4, data: toBase64Url(late) },
      { seq: 5, data: toBase64Url(merged) },
    ]);
  });

  it("refuses a snapshot that merges no more than the last one, or entries that do not exist", async () => {
    const session = await createSession();
    for (let index = 0; index < 4; index++) await write(session.code, session.owner, sealed());
    expect((await snapshot(session.code, session.owner, 3)).status).toBe(201);

    for (const covers of [3, 2, 99]) {
      const refused = await snapshot(session.code, session.owner, covers);
      expect(refused.status, String(covers)).toBe(409);
      expect(await errorCode(refused)).toBe("NOTE_STALE");
    }
    for (const covers of ["0", "-1", "two", ""]) {
      expect((await snapshot(session.code, session.owner, covers)).status, covers).toBe(400);
    }
    // A snapshot that merges more than the last one replaces it.
    expect((await snapshot(session.code, session.owner, 5)).status).toBe(201);
    const note = await read(session.code, session.owner);
    expect(note.entries.map((entry) => entry.seq)).toEqual([6]);
  });

  it("limits how many entries one device may add in ten seconds", async () => {
    const session = await createSession();
    for (let index = 0; index < 60; index++) {
      expect((await write(session.code, session.owner, sealed())).status).toBe(201);
    }
    const refused = await write(session.code, session.owner, sealed());
    expect(refused.status).toBe(429);
    // Another device has its own budget.
    const member = await join(session);
    expect((await write(session.code, member, sealed())).status).toBe(201);
  });
});
