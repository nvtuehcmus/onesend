/**
 * What the owner may change while the session runs: whether the others may
 * edit, and how the session is entered.
 */
import type { SessionRecord } from "../../src/repository/session.store";
import type { SessionObject } from "../../src/service/session.object";
import { blobKeys } from "../../src/shared/provider/blob-store";
import type {
  AccessInfoResponse,
  JoinResponse,
  NoticeEvent,
  SessionEvent,
  SlotResponse,
} from "@onesend/shared/contract";
import { routes, slotToWire } from "@onesend/shared/contract";
import {
  createLinkSlot,
  createOpenSlot,
  createPasswordSlot,
  deriveOpenKek,
  derivePasswordAccess,
  fromBase64Url,
  generateSessionKeyBytes,
  randomBytes,
  toBase64Url,
  unwrapSessionKey,
} from "@onesend/shared/protocol";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import type { TestSession } from "../helpers";
import {
  call,
  CHUNK_SIZE,
  createSession,
  dataOf,
  declareFile,
  errorCode,
  fakeArgon2id,
  join,
  openStream,
  putChunk,
  sessionUid,
  setSetting,
  storedKeys,
  uploadAll,
  view,
} from "../helpers";
import { drainPurges } from "../purges";

const NOTE_ENTRY = new Uint8Array(1 + 12 + 256 + 16).fill(7);

const isChanged = (event: SessionEvent): event is NoticeEvent => event.type === "changed";

function storedRecord(code: string): Promise<SessionRecord | undefined> {
  return runInDurableObject(env.SESSIONS.getByName(code), (_instance, state) =>
    state.storage.kv.get<SessionRecord>("session"),
  );
}

function letMembersEdit(code: string, ticket: string, membersEdit: boolean): Promise<Response> {
  return call("PATCH", routes.session(code), { ticket, json: { membersEdit } });
}

/** Sends `slot` in the place of the session's own. */
function replaceSlot(code: string, ticket: string, slot: unknown): Promise<Response> {
  return call("PUT", routes.slot(code), { ticket, json: { slot } });
}

/** Sets a password as the owner's page does. Returns the session as it is entered from then on. */
async function setPassword(session: TestSession, password: string): Promise<TestSession> {
  const slot = await createPasswordSlot(password, session.sessionKeyBytes, fakeArgon2id);
  const response = await replaceSlot(session.code, session.owner, slotToWire(slot));
  expect(response.status).toBe(200);
  const { accessToken } = await derivePasswordAccess(password, slot.kdf, fakeArgon2id);
  return { ...session, accessToken: toBase64Url(accessToken) };
}

/** Takes the password away again. Returns the session as it is entered from then on. */
async function removePassword(session: TestSession): Promise<TestSession> {
  const slot = await createOpenSlot(session.sessionKeyBytes);
  const response = await replaceSlot(session.code, session.owner, slotToWire(slot));
  expect(response.status).toBe(200);
  return { ...session, accessToken: null };
}

/** Enters as a device that already holds a ticket, with the access token a visitor would derive. */
function enterWith(session: TestSession, heldTicket: string): Promise<Response> {
  let json = {};
  if (session.accessToken !== null) json = { accessToken: session.accessToken };
  return call("POST", routes.join(session.code), { json, ticket: heldTicket });
}

async function expectRefused(response: Response, status: number, error: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(await errorCode(response)).toBe(error);
}

describe("letting the others edit, while the session runs", () => {
  it("starts and stops at the owner's word, and everyone connected is told", async () => {
    const session = await createSession({ membersEdit: false });
    const member = await join(session);
    const stream = await openStream(session.code, member);
    await stream.quiet(() => false, 50);

    expect((await letMembersEdit(session.code, session.owner, true)).status).toBe(200);
    await stream.next(isChanged);
    expect((await view(session.code, member)).membersEdit).toBe(true);
    await uploadAll(session.code, await declareFile(session.code, member, 100));
    const written = await call("POST", routes.note(session.code), {
      ticket: member,
      body: NOTE_ENTRY,
    });
    expect(written.status).toBe(201);

    expect((await letMembersEdit(session.code, session.owner, false)).status).toBe(200);
    await stream.next(isChanged);
    expect((await view(session.code, member)).membersEdit).toBe(false);
    await expectRefused(
      await call("POST", routes.note(session.code), { ticket: member, body: NOTE_ENTRY }),
      403,
      "OWNER_ONLY",
    );
    stream.close();
  });

  it("lets a file whose upload has begun arrive, and no other", async () => {
    const session = await createSession({ membersEdit: true });
    const member = await join(session);
    const begun = await declareFile(session.code, member, CHUNK_SIZE + 1);
    await putChunk(session.code, begun, 0, begun.chunks[0]!);

    await letMembersEdit(session.code, session.owner, false);
    expect((await putChunk(session.code, begun, 1, begun.chunks[1]!)).status).toBe(200);
    expect((await view(session.code, member)).files[0]).toMatchObject({ state: "complete" });
    await expectRefused(
      await call("POST", routes.files(session.code), {
        ticket: member,
        json: { ...begun.declaration, fileId: "ab".repeat(16) },
      }),
      403,
      "OWNER_ONLY",
    );
  });

  it("is the owner's alone to decide", async () => {
    const session = await createSession({ membersEdit: false });
    const member = await join(session);
    await expectRefused(await letMembersEdit(session.code, member, true), 403, "OWNER_ONLY");
    await expectRefused(
      await call("PATCH", routes.session(session.code), { json: { membersEdit: true } }),
      401,
      "TICKET_INVALID",
    );
    await expectRefused(
      await call("PATCH", routes.session(session.code), {
        ticket: session.owner,
        json: { membersEdit: "yes" },
      }),
      422,
      "VALIDATION_FAILED",
    );
    expect((await view(session.code, member)).membersEdit).toBe(false);
  });
});

describe("setting a password, while the session runs", () => {
  it("closes an open session to the code alone, and opens it to the password", async () => {
    const open = await createSession({ open: true });
    const uid = await sessionUid(open.code);

    // The owner's page unwraps the session key from the slot it is about to replace.
    const before = await dataOf<SlotResponse>(
      await call("GET", routes.slot(open.code), { ticket: open.owner }),
    );
    if (before.kind !== "open") throw new Error("expected an open slot");
    const raw = await unwrapSessionKey(
      await deriveOpenKek(fromBase64Url(before.secret)),
      fromBase64Url(before.wrappedKey),
      "open",
    );
    expect(raw).toEqual(open.sessionKeyBytes);

    const session = await setPassword(open, "correct horse battery");
    expect((await view(session.code, session.owner)).kind).toBe("password");
    const info = await dataOf<AccessInfoResponse>(await call("GET", routes.access(session.code)));
    expect(info.kind).toBe("password");
    await expectRefused(
      await call("POST", routes.join(session.code), { json: {} }),
      401,
      "ACCESS_DENIED",
    );

    const joined = await dataOf<JoinResponse>(
      await call("POST", routes.join(session.code), {
        json: { accessToken: session.accessToken },
      }),
    );
    expect(joined.kind).toBe("password");
    expect(joined.secret).toBeUndefined();
    if (info.kind !== "password") throw new Error("expected a password");
    const { kek } = await derivePasswordAccess(
      "correct horse battery",
      { ...info.kdf, salt: fromBase64Url(info.kdf.salt) },
      fakeArgon2id,
    );
    expect(await unwrapSessionKey(kek, fromBase64Url(joined.wrappedKey), "password")).toEqual(
      open.sessionKeyBytes,
    );

    // Nothing is left of the way in that the server could use: not the secret, not the slot.
    expect(await storedRecord(session.code)).not.toHaveProperty("openSecret");
    expect(await env.BLOBS.head(blobKeys.slot(uid))).toBeNull();
    expect(await storedKeys(blobKeys.slot(uid))).toHaveLength(1);
  });

  it("puts every other device out at once, and not the owner", async () => {
    const open = await createSession({ open: true });
    const member = await join(open);
    const file = await declareFile(open.code, member, CHUNK_SIZE + 1);
    await putChunk(open.code, file, 0, file.chunks[0]!);
    const ownerStream = await openStream(open.code, open.owner);
    const memberStream = await openStream(open.code, member);

    const session = await setPassword(open, "correct horse battery");
    // Told first, so that its page asks for the password; then the stream ends.
    await memberStream.next(isChanged);
    expect(await memberStream.closedBy()).toBe(1008);
    await ownerStream.next(isChanged);
    expect(await ownerStream.closedBy(100)).toBeNull();

    const refused = [
      await call("GET", routes.session(session.code), { ticket: member }),
      await call("GET", routes.note(session.code), { ticket: member }),
      await call("GET", routes.chunk(session.code, file.fileId, 0), { ticket: member }),
      await call("POST", routes.grant(session.code, file.fileId), { ticket: member }),
      await call("DELETE", routes.file(session.code, file.fileId), { ticket: member }),
    ];
    for (const response of refused) await expectRefused(response, 401, "ENTER_AGAIN");
    await expect(openStream(session.code, member)).rejects.toThrow("401");

    // The grant it still holds stores nothing more.
    await expectRefused(
      await putChunk(session.code, file, 1, file.chunks[1]!),
      409,
      "CHUNK_REJECTED",
    );
    expect((await view(session.code, session.owner)).files).toHaveLength(1);
    ownerStream.close();
  });

  it("takes the others out of the local network", async () => {
    const open = await createSession({ open: true });
    const member = await join(open);
    const ownerStream = await openStream(open.code, open.owner);
    const memberStream = await openStream(open.code, member);
    const isLan = (peers: number) => (event: SessionEvent) =>
      event.type === "lan" && event.peers.length === peers;
    ownerStream.send({ type: "lan", on: true });
    memberStream.send({ type: "lan", on: true });
    await ownerStream.next(isLan(1) as (event: SessionEvent) => event is SessionEvent);

    await setPassword(open, "correct horse battery");
    await ownerStream.next(isLan(0) as (event: SessionEvent) => event is SessionEvent);
    ownerStream.close();
  });

  it("lets a device that was put out come back as the device it was", async () => {
    const open = await createSession({ open: true });
    const member = await join(open);
    const file = await declareFile(open.code, member, CHUNK_SIZE + 1);
    await putChunk(open.code, file, 0, file.chunks[0]!);
    const session = await setPassword(open, "correct horse battery");

    // The ticket alone is not enough, nor with a wrong password.
    await expectRefused(
      await enterWith({ ...session, accessToken: null }, member),
      401,
      "ACCESS_DENIED",
    );
    await expectRefused(
      await enterWith({ ...session, accessToken: toBase64Url(randomBytes(32)) }, member),
      401,
      "ACCESS_DENIED",
    );
    await expectRefused(
      await call("GET", routes.session(session.code), { ticket: member }),
      401,
      "ENTER_AGAIN",
    );

    const response = await enterWith(session, member);
    expect(response.status).toBe(200);
    expect((await dataOf<JoinResponse>(response)).ticket).toBe(member);
    const state = await view(session.code, member);
    // The same device: no more devices than before, and its file is still its own.
    expect(state.usage.devices).toBe(2);
    expect(state.files[0]).toMatchObject({ id: file.fileId, mine: true, committed: 1 });
    expect((await putChunk(session.code, file, 1, file.chunks[1]!)).status).toBe(200);
    expect((await view(session.code, member)).files[0]).toMatchObject({ state: "complete" });
  });

  it("changes nothing for a device that is still inside", async () => {
    const session = await createSession({ password: "correct horse battery" });
    const member = await join(session);
    const { ticket } = await dataOf<JoinResponse>(await enterWith(session, member));
    expect(ticket).toBe(member);
    expect((await view(session.code, member)).usage.devices).toBe(2);
  });

  it("gives any other ticket a device of its own", async () => {
    const session = await createSession({ password: "correct horse battery" });
    const elsewhere = await createSession({ open: true });
    // A ticket of another session, one that was never issued, and the owner's, which stays the owner's.
    for (const held of [elsewhere.owner, "t1.aaaa.bbbb", session.owner]) {
      const { ticket } = await dataOf<JoinResponse>(await enterWith(session, held));
      expect(ticket).not.toBe(held);
      expect((await view(session.code, ticket)).role).toBe("member");
    }
    expect((await view(session.code, session.owner)).role).toBe("owner");
  });

  it("replaces the password it had: only the new one works", async () => {
    const first = await createSession({ password: "the first one" });
    const slot = await dataOf<SlotResponse>(
      await call("GET", routes.slot(first.code), { ticket: first.owner }),
    );
    // What unwraps the key with the current password, and not what proves it.
    expect(Object.keys(slot).sort()).toEqual(["kdf", "kind", "wrappedKey"]);

    const member = await join(first);
    const second = await setPassword(first, "the second one");
    await expectRefused(await enterWith(first, member), 401, "ACCESS_DENIED");
    expect((await enterWith(second, member)).status).toBe(200);

    // Again: each change puts the others out, and leaves one slot behind. The
    // object reads it from the store once it has slept.
    const third = await setPassword(second, "the third one");
    await evictDurableObject(env.SESSIONS.getByName(first.code));
    await expectRefused(await enterWith(second, member), 401, "ACCESS_DENIED");
    expect((await enterWith(third, member)).status).toBe(200);
    expect(await storedKeys(blobKeys.slot(await sessionUid(first.code)))).toHaveLength(1);
  });

  it("takes the place of an end-to-end link", async () => {
    const link = await createSession();
    const slot = await dataOf<SlotResponse>(
      await call("GET", routes.slot(link.code), { ticket: link.owner }),
    );
    expect(Object.keys(slot).sort()).toEqual(["kind", "wrappedKey"]);

    const session = await setPassword(link, "correct horse battery");
    const info = await dataOf<AccessInfoResponse>(await call("GET", routes.access(link.code)));
    expect(info.kind).toBe("password");
    await expectRefused(
      await call("POST", routes.join(link.code), { json: { accessToken: link.accessToken } }),
      401,
      "ACCESS_DENIED",
    );
    await join(session);
  });

  it("forgets the wrong attempts at the old one", async () => {
    await setSetting("lockout_steps", []);
    await setSetting("lockout_hard_failures", 2);
    const session = await createSession({ password: "the first one" });
    await setSetting("lockout_hard_failures", 20);
    await setSetting("lockout_steps", [
      { failures: 5, seconds: 60 },
      { failures: 10, seconds: 900 },
    ]);
    for (let i = 0; i < 2; i++) {
      await call("POST", routes.join(session.code), {
        headers: { "cf-connecting-ip": "203.0.113.77" },
        json: { accessToken: toBase64Url(randomBytes(32)) },
      });
    }
    const state = await view(session.code, session.owner);
    expect(state.attempts).toEqual({ failed: 2, blocked: true });

    const renewed = await setPassword(session, "the second one");
    expect((await view(session.code, session.owner)).attempts).toEqual({
      failed: 0,
      blocked: false,
    });
    await join(renewed);
  });

  it("leaves a locked session locked", async () => {
    const open = await createSession({ open: true });
    const member = await join(open);
    await call("POST", routes.lock(open.code), { ticket: open.owner });
    const session = await setPassword(open, "correct horse battery");
    expect((await view(session.code, session.owner)).state).toBe("locked");
    await expectRefused(await enterWith(session, member), 423, "SESSION_LOCKED");
    await call("POST", routes.unlock(session.code), { ticket: session.owner });
    expect((await enterWith(session, member)).status).toBe(200);
  });

  it("is the owner's alone, with a slot a device could use", async () => {
    const session = await createSession({ open: true });
    const member = await join(session);
    const password = slotToWire(
      await createPasswordSlot("a password", session.sessionKeyBytes, fakeArgon2id),
    );
    const { code, owner } = session;
    await expectRefused(
      await call("GET", routes.slot(code), { ticket: member }),
      403,
      "OWNER_ONLY",
    );
    await expectRefused(await replaceSlot(code, member, password), 403, "OWNER_ONLY");
    await expectRefused(
      await call("PUT", routes.slot(code), { json: { slot: password } }),
      401,
      "TICKET_INVALID",
    );

    // Never a link: the session was open, so nothing can make it end to end again.
    const link = slotToWire((await createLinkSlot(session.sessionKeyBytes)).slot);
    await expectRefused(await replaceSlot(code, owner, link), 422, "VALIDATION_FAILED");
    const weak = { ...password, kdf: { ...password.kdf, memoryKiB: 8 } };
    await expectRefused(await replaceSlot(code, owner, weak), 400, "BAD_REQUEST");
    const other = slotToWire(await createOpenSlot(generateSessionKeyBytes()));
    const open = slotToWire(await createOpenSlot(session.sessionKeyBytes));
    await expectRefused(
      await replaceSlot(code, owner, { ...open, secret: other.secret }),
      400,
      "BAD_REQUEST",
    );

    // None of it changed a thing.
    expect((await view(code, member)).kind).toBe("open");
    await join(session);
  });

  it("is done ten times a minute at most", async () => {
    const session = await createSession({ open: true });
    for (let i = 0; i < 9; i++) await setPassword(session, "correct horse battery");
    const closed = await setPassword(session, "the last of the ten");
    await expectRefused(
      await replaceSlot(
        session.code,
        session.owner,
        slotToWire(await createOpenSlot(session.sessionKeyBytes)),
      ),
      429,
      "RATE_LIMITED",
    );
    expect((await view(closed.code, await join(closed))).kind).toBe("password");
  });

  it("deletes the slot with everything else when the session ends", async () => {
    const session = await setPassword(await createSession({ open: true }), "correct horse");
    const uid = await sessionUid(session.code);
    await uploadAll(session.code, await declareFile(session.code, session.owner, 100));
    await call("DELETE", routes.session(session.code), { ticket: session.owner });
    await runDurableObjectAlarm(env.SESSIONS.getByName(session.code));
    await drainPurges();
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
  });
});

describe("removing the password, while the session runs", () => {
  it("opens the session to its code, and puts nobody out", async () => {
    const closed = await createSession({ password: "correct horse battery" });
    const member = await join(closed);
    const session = await removePassword(closed);
    expect((await view(session.code, member)).kind).toBe("open");
    const info = await dataOf<AccessInfoResponse>(await call("GET", routes.access(session.code)));
    expect(info).toEqual({ kind: "open" });

    const joined = await dataOf<JoinResponse>(
      await call("POST", routes.join(session.code), { json: {} }),
    );
    const raw = await unwrapSessionKey(
      await deriveOpenKek(fromBase64Url(joined.secret!)),
      fromBase64Url(joined.wrappedKey),
      "open",
    );
    expect(raw).toEqual(closed.sessionKeyBytes);
  });

  it("lets the devices that were put out back in", async () => {
    const open = await createSession({ open: true });
    const member = await join(open);
    const closed = await setPassword(open, "correct horse battery");
    await expectRefused(
      await call("GET", routes.session(open.code), { ticket: member }),
      401,
      "ENTER_AGAIN",
    );
    await removePassword(closed);
    expect((await view(open.code, member)).usage.devices).toBe(2);
  });
});

/** The parts of a session object that other requests may run in the middle of. */
interface Interruptible {
  blobs: { putBytes: (key: string, bytes: Uint8Array) => Promise<void> };
  matchesSlot: (slot: unknown, accessToken: string) => Promise<boolean>;
}

describe("what was under way when the owner changed something", () => {
  it("is refused: an entry with the password that was", async () => {
    const session = await createSession({ password: "the first one" });
    const slot = slotToWire(
      await createPasswordSlot("the second one", session.sessionKeyBytes, fakeArgon2id),
    );
    const outcome = await runInDurableObject(
      env.SESSIONS.getByName(session.code),
      async (instance: SessionObject) => {
        const inside = instance as unknown as Interruptible;
        const matches = inside.matchesSlot.bind(instance);
        inside.matchesSlot = async (...args) => {
          inside.matchesSlot = matches;
          const matched = await matches(...args);
          await instance.replaceSlot(session.owner, slot);
          return matched;
        };
        return instance.join(session.accessToken);
      },
    );
    expect(outcome).toEqual({ ok: false, error: "ACCESS_DENIED" });
    const state = await view(session.code, session.owner);
    expect(state.usage.devices).toBe(1);
    // It was the right one a moment ago, so it is no wrong attempt.
    expect(state.attempts?.failed).toBe(0);
  });

  /** Runs `work` on the session's object, with `meanwhile` in the middle of what it stores next. */
  function interrupted<T>(
    code: string,
    meanwhile: (instance: SessionObject) => Promise<unknown>,
    work: (instance: SessionObject) => Promise<T>,
  ): Promise<T> {
    return runInDurableObject(env.SESSIONS.getByName(code), (instance: SessionObject) => {
      const { blobs } = instance as unknown as Interruptible;
      const put = blobs.putBytes.bind(blobs);
      blobs.putBytes = async (...args) => {
        blobs.putBytes = put;
        await put(...args);
        await meanwhile(instance);
      };
      return work(instance);
    });
  }

  const declaration = {
    fileId: "cd".repeat(16),
    chunkSize: CHUNK_SIZE,
    chunks: 1,
    size: 100,
    meta: toBase64Url(randomBytes(285)),
  };
  const noteWrite = { kind: "update", covers: 0 } as const;

  it("is refused: a change by a device that may no longer edit", async () => {
    const session = await createSession({ membersEdit: true });
    const member = await join(session);
    const stop = (instance: SessionObject) => instance.setMembersEdit(session.owner, false);
    const start = () => letMembersEdit(session.code, session.owner, true);
    const refused = { ok: false, error: "OWNER_ONLY" };
    expect(
      await interrupted(session.code, stop, (instance) =>
        instance.declareFile(member, declaration, "network"),
      ),
    ).toEqual(refused);
    await start();
    expect(
      await interrupted(session.code, stop, (instance) =>
        instance.writeNote(member, noteWrite, NOTE_ENTRY),
      ),
    ).toEqual(refused);

    const state = await view(session.code, session.owner);
    expect(state.files).toEqual([]);
    expect(state.usage).toMatchObject({ files: 0, bytes: 0 });
    expect(state.noteLast).toBe(0);
  });

  it("is refused: a change by a device that a password put out", async () => {
    const session = await createSession({ open: true, membersEdit: true });
    const member = await join(session);
    const wire = slotToWire(
      await createPasswordSlot("a password", session.sessionKeyBytes, fakeArgon2id),
    );
    const putOut = (instance: SessionObject) => instance.replaceSlot(session.owner, wire);
    expect(
      await interrupted(session.code, putOut, (instance) =>
        instance.declareFile(member, declaration, "network"),
      ),
    ).toEqual({ ok: false, error: "ENTER_AGAIN" });
    expect((await view(session.code, session.owner)).files).toEqual([]);
  });

  it("is refused: a password, when the session ends meanwhile", async () => {
    const session = await createSession({ open: true });
    const uid = await sessionUid(session.code);
    const wire = slotToWire(
      await createPasswordSlot("a password", session.sessionKeyBytes, fakeArgon2id),
    );
    expect(
      await interrupted(
        session.code,
        (instance) => instance.destroy(session.owner),
        (instance) => instance.replaceSlot(session.owner, wire),
      ),
    ).toEqual({ ok: false, error: "TICKET_INVALID" });
    // Only the slot the session began with is left, for its deletion to take.
    expect(await storedKeys(blobKeys.slot(uid))).toEqual([blobKeys.slot(uid)]);
  });
});

describe("a session that an older version created", () => {
  it("can put its devices out too", async () => {
    const open = await createSession({ open: true });
    const member = await join(open);
    const object = env.SESSIONS.getByName(open.code);
    await runInDurableObject(object, (_instance, state) => {
      state.storage.sql.exec("ALTER TABLE devices DROP COLUMN outside");
    });
    await evictDurableObject(object);

    expect((await view(open.code, member)).role).toBe("member");
    const session = await setPassword(open, "correct horse battery");
    await expectRefused(
      await call("GET", routes.session(session.code), { ticket: member }),
      401,
      "ENTER_AGAIN",
    );
    expect((await enterWith(session, member)).status).toBe(200);
  });
});
