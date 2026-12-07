/** Thumbnails: a file's small sealed picture, which the server stores and serves without reading it. */
import type { SessionObject } from "../../src/service/session.object";
import { SESSION_CEILINGS } from "../../src/service/session.policy";
import type { BlobStore } from "../../src/shared/provider/blob-store";
import { blobKeys } from "../../src/shared/provider/blob-store";
import type { NoticeEvent, SessionEvent } from "@onesend/shared/contract";
import { GRANT_HEADER, routes } from "@onesend/shared/contract";
import { MAX_SEALED_THUMB_BYTES, MIN_SEALED_THUMB_BYTES, toHex } from "@onesend/shared/protocol";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { TestFile, TestSession } from "../helpers";
import {
  call,
  createSession,
  declareFile,
  errorCode,
  join,
  openStream,
  putChunk,
  sessionUid,
  storedKeys,
  uploadAll,
  view,
} from "../helpers";
import { drainPurges } from "../purges";

/** A sealed thumbnail of two padding blocks, as it leaves a browser. The server only counts its bytes. */
const SEALED = new Uint8Array(1 + 12 + 2 * 4096 + 16).map((_, index) => index & 0xff);

const isChanged = (event: SessionEvent): event is NoticeEvent => event.type === "changed";

afterEach(() => {
  vi.useRealTimers();
});

function putThumb(
  code: string,
  file: Pick<TestFile, "fileId" | "grant">,
  body: Uint8Array = SEALED,
): Promise<Response> {
  return call("PUT", routes.thumb(code, file.fileId), {
    body,
    headers: { [GRANT_HEADER]: file.grant },
  });
}

async function readThumb(code: string, fileId: string, ticket: string): Promise<Uint8Array> {
  const response = await call("GET", routes.thumb(code, fileId), { ticket });
  expect(response.status).toBe(200);
  return new Uint8Array(await response.arrayBuffer());
}

async function expectRefused(response: Response, status: number, code: string): Promise<void> {
  expect(response.status).toBe(status);
  expect(await errorCode(response)).toBe(code);
}

async function storedThumb(session: TestSession, file: TestFile): Promise<string[]> {
  return storedKeys(blobKeys.thumb(await sessionUid(session.code), file.fileId));
}

describe("a thumbnail", () => {
  it("is stored beside its file, and every device of the session may look at it", async () => {
    const session = await createSession();
    const member = await join(session);
    const stream = await openStream(session.code, member);
    const file = await declareFile(session.code, session.owner, 1000);
    const plain = await declareFile(session.code, session.owner, 1000);
    expect((await view(session.code, member)).files.map((entry) => entry.thumb)).toEqual([
      false,
      false,
    ]);

    // While the file itself is still on its way.
    await stream.quiet(isChanged);
    expect((await putThumb(session.code, file)).status).toBe(200);
    await stream.next(isChanged);
    stream.close();

    const { files } = await view(session.code, member);
    expect(files.map((entry) => [entry.id, entry.thumb])).toEqual([
      [file.fileId, true],
      [plain.fileId, false],
    ]);
    expect(await readThumb(session.code, file.fileId, member)).toEqual(SEALED);
    expect(await readThumb(session.code, file.fileId, session.owner)).toEqual(SEALED);

    const response = await call("GET", routes.thumb(session.code, file.fileId), { ticket: member });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    await response.arrayBuffer();

    await expectRefused(
      await call("GET", routes.thumb(session.code, plain.fileId), { ticket: member }),
      404,
      "NOT_FOUND",
    );
  });

  it("is no download: it neither uses one up nor ends the session", async () => {
    const session = await createSession({ burnAfterDownloads: 1 });
    const member = await join(session);
    const file = await declareFile(session.code, session.owner, 1000);
    await uploadAll(session.code, file);
    await putThumb(session.code, file);
    await readThumb(session.code, file.fileId, member);
    await readThumb(session.code, file.fileId, member);

    const state = await view(session.code, member);
    expect(state.usage.downloads).toBe(0);
    // Nor does it open the file: its chunks are still for those who download it.
    const chunk = await call("GET", routes.chunk(session.code, file.fileId, 0), { ticket: member });
    expect(chunk.status).toBe(404);
  });

  it("goes up only under its own file's grant", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    const other = await declareFile(session.code, session.owner, 1000);

    const path = routes.thumb(session.code, file.fileId);
    await expectRefused(await call("PUT", path, { body: SEALED }), 403, "GRANT_INVALID");
    await expectRefused(
      await call("PUT", path, { body: SEALED, headers: { [GRANT_HEADER]: other.grant } }),
      403,
      "GRANT_INVALID",
    );
    // A ticket is no grant.
    await expectRefused(
      await call("PUT", path, { body: SEALED, ticket: session.owner }),
      403,
      "GRANT_INVALID",
    );
    const foreign = await createSession();
    await expectRefused(
      await call("PUT", routes.thumb(foreign.code, file.fileId), {
        body: SEALED,
        headers: { [GRANT_HEADER]: file.grant },
      }),
      403,
      "GRANT_INVALID",
    );

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    await expectRefused(await putThumb(session.code, file), 403, "GRANT_INVALID");
    vi.useRealTimers();
    expect(await storedThumb(session, file)).toEqual([]);
  });

  it("is read only with a ticket of the session", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    await putThumb(session.code, file);
    const path = routes.thumb(session.code, file.fileId);
    await expectRefused(await call("GET", path), 401, "TICKET_INVALID");
    const stranger = await createSession();
    await expectRefused(await call("GET", path, { ticket: stranger.owner }), 401, "TICKET_INVALID");
    // The grant it went up with opens nothing.
    await expectRefused(
      await call("GET", path, { headers: { [GRANT_HEADER]: file.grant } }),
      401,
      "TICKET_INVALID",
    );
  });

  it("is as large as a sealed thumbnail can be, and no larger", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    const small = new Uint8Array(MIN_SEALED_THUMB_BYTES - 1);
    await expectRefused(await putThumb(session.code, file, small), 400, "BAD_REQUEST");
    const large = new Uint8Array(MAX_SEALED_THUMB_BYTES + 1);
    await expectRefused(await putThumb(session.code, file, large), 413, "PAYLOAD_TOO_LARGE");
    expect(await storedThumb(session, file)).toEqual([]);

    const most = new Uint8Array(MAX_SEALED_THUMB_BYTES);
    expect((await putThumb(session.code, file, most)).status).toBe(200);
  });

  it("is given once", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    expect((await putThumb(session.code, file)).status).toBe(200);
    const another = SEALED.slice().fill(7);
    await expectRefused(await putThumb(session.code, file, another), 400, "BAD_REQUEST");
    expect(await readThumb(session.code, file.fileId, session.owner)).toEqual(SEALED);
  });

  it("is given once, even when two arrive together", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    const uid = await sessionUid(session.code);
    const another = SEALED.slice().fill(7);
    const outcomes = await runInDurableObject(
      env.SESSIONS.getByName(session.code),
      (instance: SessionObject) =>
        Promise.all([
          instance.storeThumb(uid, file.fileId, SEALED),
          instance.storeThumb(uid, file.fileId, another),
        ]),
    );
    expect(outcomes).toEqual([{ ok: true }, { ok: false, error: "BAD_REQUEST" }]);
    expect(await readThumb(session.code, file.fileId, session.owner)).toEqual(SEALED);
  });

  it("comes on top of the session's space, up to a point", async () => {
    const session = await createSession();
    const first = await declareFile(session.code, session.owner, 1000);
    const second = await declareFile(session.code, session.owner, 1000);
    const { bytes } = (await view(session.code, session.owner)).usage;
    await putThumb(session.code, first);
    expect((await view(session.code, session.owner)).usage.bytes).toBe(bytes);

    await runInDurableObject(env.SESSIONS.getByName(session.code), (_instance, state) => {
      state.storage.sql.exec(
        "UPDATE files SET thumb_bytes = ? WHERE id = ?",
        SESSION_CEILINGS.thumbBytes,
        first.fileId,
      );
    });
    await expectRefused(await putThumb(session.code, second), 403, "LIMIT_BYTES");
    // The file itself still arrives.
    expect((await putChunk(session.code, second, 0, second.chunks[0]!)).status).toBe(200);
  });
});

describe("when the session changes", () => {
  it("a locked session takes no thumbnail, and shows members none", async () => {
    const session = await createSession();
    const member = await join(session);
    const file = await declareFile(session.code, member, 1000);
    const other = await declareFile(session.code, member, 1000);
    await putThumb(session.code, other);
    await call("POST", routes.lock(session.code), { ticket: session.owner });

    await expectRefused(await putThumb(session.code, file), 409, "CHUNK_REJECTED");
    expect(await storedThumb(session, file)).toEqual([]);
    await expectRefused(
      await call("GET", routes.thumb(session.code, other.fileId), { ticket: member }),
      423,
      "SESSION_LOCKED",
    );
    expect(await readThumb(session.code, other.fileId, session.owner)).toEqual(SEALED);

    await call("POST", routes.unlock(session.code), { ticket: session.owner });
    expect((await putThumb(session.code, file)).status).toBe(200);
  });

  it("a thumbnail goes with its file", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    await uploadAll(session.code, file);
    await putThumb(session.code, file);
    await call("DELETE", routes.file(session.code, file.fileId), { ticket: session.owner });

    await expectRefused(
      await call("GET", routes.thumb(session.code, file.fileId), { ticket: session.owner }),
      404,
      "NOT_FOUND",
    );
    await expectRefused(await putThumb(session.code, file), 409, "CHUNK_REJECTED");
    expect(await runDurableObjectAlarm(env.SESSIONS.getByName(session.code))).toBe(true);
    expect(await drainPurges()).toEqual([]);
    expect(await storedThumb(session, file)).toEqual([]);
  });

  it("a thumbnail goes with its session", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    await putThumb(session.code, file);
    const uid = await sessionUid(session.code);
    await call("DELETE", routes.session(session.code), { ticket: session.owner });

    await expectRefused(await putThumb(session.code, file), 409, "CHUNK_REJECTED");
    expect(await runDurableObjectAlarm(env.SESSIONS.getByName(session.code))).toBe(true);
    await drainPurges();
    expect(await storedKeys(blobKeys.session(uid))).toEqual([]);
  });

  /** Stores a thumbnail in the session's object, with `meanwhile` while it is being written. */
  function interrupted(
    code: string,
    uid: string,
    fileId: string,
    meanwhile: (instance: SessionObject) => Promise<unknown>,
  ) {
    return runInDurableObject(env.SESSIONS.getByName(code), (instance: SessionObject) => {
      const { blobs } = instance as unknown as { blobs: BlobStore };
      const put = blobs.putBytes.bind(blobs);
      blobs.putBytes = async (...args) => {
        blobs.putBytes = put;
        await put(...args);
        await meanwhile(instance);
      };
      return instance.storeThumb(uid, fileId, SEALED);
    });
  }

  it("one that was on its way when its file was deleted is not kept", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    const uid = await sessionUid(session.code);
    const outcome = await interrupted(session.code, uid, file.fileId, (instance) =>
      instance.deleteFile(session.owner, file.fileId),
    );
    expect(outcome).toEqual({ ok: false, error: "CHUNK_REJECTED" });
    expect(await storedThumb(session, file)).toEqual([]);
  });

  it("one that was on its way when the session ended is not kept", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    const uid = await sessionUid(session.code);
    const outcome = await interrupted(session.code, uid, file.fileId, (instance) =>
      instance.destroy(session.owner),
    );
    expect(outcome).toEqual({ ok: false, error: "CHUNK_REJECTED" });
    expect(await storedThumb(session, file)).toEqual([]);
  });

  it("a device that was put out adds no more of them", async () => {
    const session = await createSession();
    const member = await join(session);
    const file = await declareFile(session.code, member, 1000);
    await runInDurableObject(env.SESSIONS.getByName(session.code), (_instance, state) => {
      state.storage.sql.exec("UPDATE devices SET outside = 1 WHERE role <> 'owner'");
    });
    await expectRefused(await putThumb(session.code, file), 409, "CHUNK_REJECTED");
    expect(await storedThumb(session, file)).toEqual([]);
  });

  it("another session's object does not take it", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    const outcome = await runInDurableObject(
      env.SESSIONS.getByName(session.code),
      (instance: SessionObject) =>
        instance.storeThumb(toHex(new Uint8Array(16)), file.fileId, SEALED),
    );
    expect(outcome).toEqual({ ok: false, error: "CHUNK_REJECTED" });
  });
});

describe("a session that an older version created", () => {
  it("can have thumbnails too", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    const object = env.SESSIONS.getByName(session.code);
    await runInDurableObject(object, (_instance, state) => {
      state.storage.sql.exec("ALTER TABLE files DROP COLUMN thumb_bytes");
    });
    await evictDurableObject(object);

    expect((await view(session.code, session.owner)).files[0]).toMatchObject({ thumb: false });
    expect((await putThumb(session.code, file)).status).toBe(200);
    expect((await view(session.code, session.owner)).files[0]).toMatchObject({ thumb: true });
  });
});
