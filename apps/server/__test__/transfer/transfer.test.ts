import { blobKeys } from "../../src/shared/provider/blob-store";
import type { GrantResponse, UploadStatusResponse } from "@onesend/shared/contract";
import { GRANT_HEADER, MAX_FILES_PER_DELETE, routes } from "@onesend/shared/contract";
import {
  CHUNK_OVERHEAD_BYTES,
  fromBase64Url,
  randomBytes,
  toBase64Url,
  toHex,
} from "@onesend/shared/protocol";
import { runDurableObjectAlarm } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  call,
  CHUNK_SIZE,
  createSession,
  dataOf,
  declareFile,
  errorCode,
  join,
  putChunk,
  sessionUid,
  setPlan,
  storedKeys,
  uploadAll,
  view,
} from "../helpers";
import { drainPurges } from "../purges";

afterEach(() => {
  vi.useRealTimers();
});

describe("uploading and downloading", () => {
  it("stores chunks, shows progress and serves them to another device", async () => {
    const session = await createSession();
    const member = await join(session);
    const file = await declareFile(session.code, session.owner, CHUNK_SIZE * 2 + 100);
    expect(file.chunks).toHaveLength(3);

    expect((await putChunk(session.code, file, 0, file.chunks[0]!)).status).toBe(200);
    let state = await view(session.code, member);
    expect(state.files).toHaveLength(1);
    expect(state.files[0]).toMatchObject({
      id: file.fileId,
      chunks: 3,
      committed: 1,
      state: "uploading",
      mine: false,
      meta: file.declaration.meta,
    });

    await uploadAll(session.code, file);
    state = await view(session.code, session.owner);
    expect(state.files[0]).toMatchObject({
      committed: 3,
      state: "complete",
      mine: true,
      storedBytes: file.chunks.reduce((sum, chunk) => sum + chunk.length, 0),
    });

    const uid = await sessionUid(session.code);
    expect((await storedKeys(blobKeys.session(uid))).sort()).toEqual(
      [
        blobKeys.slot(uid),
        blobKeys.meta(uid, file.fileId),
        blobKeys.chunk(uid, file.fileId, 0),
        blobKeys.chunk(uid, file.fileId, 1),
        blobKeys.chunk(uid, file.fileId, 2),
      ].sort(),
    );

    // A device must register a download before it can read chunks.
    const early = await call("GET", routes.chunk(session.code, file.fileId, 1), { ticket: member });
    expect(early.status).toBe(404);

    expect(
      (await call("POST", routes.download(session.code, file.fileId), { ticket: member })).status,
    ).toBe(200);
    const response = await call("GET", routes.chunk(session.code, file.fileId, 1), {
      ticket: member,
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toBe("application/octet-stream");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(file.chunks[1]);

    // Counted once per device and file; an uploader reading its own file is not counted.
    await call("POST", routes.download(session.code, file.fileId), { ticket: member });
    await call("POST", routes.download(session.code, file.fileId), { ticket: session.owner });
    const own = await call("GET", routes.chunk(session.code, file.fileId, 0), {
      ticket: session.owner,
    });
    expect(own.status).toBe(200);
    await own.arrayBuffer();
    expect((await view(session.code, session.owner)).usage.downloads).toBe(1);
  });

  it("counts a retried chunk once", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, CHUNK_SIZE + 10);
    await putChunk(session.code, file, 0, file.chunks[0]!);
    await putChunk(session.code, file, 0, file.chunks[0]!);
    const state = await view(session.code, session.owner);
    expect(state.files[0]).toMatchObject({ committed: 1, storedBytes: file.chunks[0]!.length });
  });

  it("reports which chunks are stored, so an upload can resume", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, CHUNK_SIZE * 9 + 1);
    for (const index of [0, 3, 9]) await putChunk(session.code, file, index, file.chunks[index]!);

    const response = await call("GET", routes.upload(session.code, file.fileId), {
      ticket: session.owner,
    });
    const status = await dataOf<UploadStatusResponse>(response);
    expect(status.chunks).toBe(10);
    // Bits 0 and 3 of the first byte, bit 1 of the second.
    expect([...fromBase64Url(status.committed)]).toEqual([0b0000_1001, 0b0000_0010]);

    const member = await join(session);
    const foreign = await call("GET", routes.upload(session.code, file.fileId), { ticket: member });
    expect(foreign.status).toBe(404);
  });
});

describe("upload grants", () => {
  it("are required, bound to one file, and cannot be altered", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    const other = await declareFile(session.code, session.owner, 1000);
    const body = file.chunks[0]!;
    const path = routes.chunk(session.code, file.fileId, 0);

    const missing = await call("PUT", path, { body });
    expect(missing.status).toBe(403);
    expect(await errorCode(missing)).toBe("GRANT_INVALID");

    const wrongFile = await call("PUT", path, { body, headers: { [GRANT_HEADER]: other.grant } });
    expect(wrongFile.status).toBe(403);

    const [version, payload, signature] = file.grant.split(".");
    const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payload!))) as object;
    const inflated = toBase64Url(
      new TextEncoder().encode(JSON.stringify({ ...claims, maxBytes: 10_000_000 })),
    );
    const tampered = await call("PUT", path, {
      body,
      headers: { [GRANT_HEADER]: `${version}.${inflated}.${signature}` },
    });
    expect(tampered.status).toBe(403);

    // A grant of one session is useless in another, even for the same file id.
    const elsewhere = await createSession();
    const crossSession = await call("PUT", routes.chunk(elsewhere.code, file.fileId, 0), {
      body,
      headers: { [GRANT_HEADER]: file.grant },
    });
    expect(crossSession.status).toBe(403);
  });

  it("expire, and can be renewed by the uploading device only", async () => {
    const session = await createSession();
    const member = await join(session);
    const file = await declareFile(session.code, session.owner, 1000);

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 11 * 60 * 1000);
    const late = await putChunk(session.code, file, 0, file.chunks[0]!);
    expect(late.status).toBe(403);
    expect(await errorCode(late)).toBe("GRANT_INVALID");

    const stranger = await call("POST", routes.grant(session.code, file.fileId), {
      ticket: member,
    });
    expect(stranger.status).toBe(404);

    const renewed = await call("POST", routes.grant(session.code, file.fileId), {
      ticket: session.owner,
    });
    expect(renewed.status).toBe(200);
    const { grant } = await dataOf<GrantResponse>(renewed);
    expect((await putChunk(session.code, { ...file, grant }, 0, file.chunks[0]!)).status).toBe(200);
  });
});

describe("chunk sizes", () => {
  it("are bounded by the grant before the body is read", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, CHUNK_SIZE * 2);

    const beyond = await putChunk(session.code, file, 2, file.chunks[0]!);
    expect(beyond.status).toBe(400);

    const tooLarge = await putChunk(session.code, file, 0, new Uint8Array(CHUNK_SIZE + 31));
    expect(tooLarge.status).toBe(413);
    expect(await errorCode(tooLarge)).toBe("PAYLOAD_TOO_LARGE");

    const tooSmall = await putChunk(
      session.code,
      file,
      0,
      new Uint8Array(CHUNK_OVERHEAD_BYTES - 1),
    );
    expect(tooSmall.status).toBe(400);

    const noLength = await call("PUT", routes.chunk(session.code, file.fileId, 0), {
      stream: new Blob([file.chunks[0]!]).stream().pipeThrough(new TransformStream()),
      headers: { [GRANT_HEADER]: file.grant },
    });
    expect(noLength.status).toBe(411);
    expect(await errorCode(noLength)).toBe("LENGTH_REQUIRED");

    expect(await storedKeys(blobKeys.file(await sessionUid(session.code), file.fileId))).toEqual([
      blobKeys.meta(await sessionUid(session.code), file.fileId),
    ]);
  });

  it("never let a file store more than was reserved for it", async () => {
    const session = await createSession();
    // The last chunk holds 10 plaintext bytes; a full-size body there is refused and removed.
    const file = await declareFile(session.code, session.owner, CHUNK_SIZE + 10);
    const oversized = await putChunk(session.code, file, 1, file.chunks[0]!);
    expect(oversized.status).toBe(409);
    expect(await errorCode(oversized)).toBe("CHUNK_REJECTED");

    const uid = await sessionUid(session.code);
    expect(await storedKeys(blobKeys.file(uid, file.fileId))).toEqual([
      blobKeys.meta(uid, file.fileId),
    ]);
  });
});

describe("declaring files", () => {
  it("lets files take the session's space, and nothing else bounds them", async () => {
    await setPlan("max_session_bytes", CHUNK_SIZE * 4);
    // The older limit columns are no longer read: setting them changes nothing.
    await setPlan("max_files", 1);
    await setPlan("max_file_bytes", 1);
    try {
      const session = await createSession();
      const declare = (size: number, chunks?: number) =>
        call("POST", routes.files(session.code), {
          ticket: session.owner,
          json: {
            fileId: toHex(randomBytes(16)),
            kind: "file",
            chunkSize: CHUNK_SIZE,
            chunks: chunks ?? Math.max(1, Math.ceil(size / CHUNK_SIZE)),
            size,
            meta: toBase64Url(randomBytes(285)),
          },
        });

      const tooBig = await declare(CHUNK_SIZE * 4);
      expect(tooBig.status).toBe(403);
      expect(await errorCode(tooBig)).toBe("LIMIT_BYTES");

      const wrongChunks = await declare(CHUNK_SIZE * 2, 5);
      expect(wrongChunks.status).toBe(400);

      expect((await declare(CHUNK_SIZE * 3)).status).toBe(201);
      // 3 chunks are reserved (plus overhead); another 2 would pass the session's space.
      const overSession = await declare(CHUNK_SIZE * 2);
      expect(overSession.status).toBe(403);
      expect(await errorCode(overSession)).toBe("LIMIT_BYTES");

      for (let index = 0; index < 5; index++) expect((await declare(100)).status).toBe(201);

      const usage = (await view(session.code, session.owner)).usage;
      expect(usage.files).toBe(6);
      expect(usage.bytes).toBe(
        CHUNK_SIZE * 3 + 3 * CHUNK_OVERHEAD_BYTES + 5 * (100 + CHUNK_OVERHEAD_BYTES),
      );
    } finally {
      await setPlan("max_files", 200);
      await setPlan("max_session_bytes", 2_147_483_648);
      await setPlan("max_file_bytes", 2_147_483_648);
    }
  });

  it("refuses a file id that is already taken", async () => {
    const session = await createSession();
    const file = await declareFile(session.code, session.owner, 1000);
    const again = await call("POST", routes.files(session.code), {
      ticket: session.owner,
      json: file.declaration,
    });
    expect(again.status).toBe(400);
  });
});

describe("while a session is locked", () => {
  it("a member's chunk in flight is refused and not kept", async () => {
    const session = await createSession();
    const member = await join(session);
    const file = await declareFile(session.code, member, 1000);
    await call("POST", routes.lock(session.code), { ticket: session.owner });

    const refused = await putChunk(session.code, file, 0, file.chunks[0]!);
    expect(refused.status).toBe(409);
    const uid = await sessionUid(session.code);
    expect(await storedKeys(blobKeys.chunk(uid, file.fileId, 0))).toEqual([]);

    await call("POST", routes.unlock(session.code), { ticket: session.owner });
    expect((await putChunk(session.code, file, 0, file.chunks[0]!)).status).toBe(200);
  });

  it("a chunk stored before, sent again, is refused but not lost", async () => {
    const session = await createSession();
    const member = await join(session);
    const file = await declareFile(session.code, member, 1000);
    expect((await putChunk(session.code, file, 0, file.chunks[0]!)).status).toBe(200);
    await call("POST", routes.lock(session.code), { ticket: session.owner });

    // A retry whose first answer was lost arrives after the lock.
    expect((await putChunk(session.code, file, 0, file.chunks[0]!)).status).toBe(409);
    const uid = await sessionUid(session.code);
    const stored = await env.BLOBS.get(blobKeys.chunk(uid, file.fileId, 0));
    expect(stored).not.toBeNull();
    expect(new Uint8Array(await stored!.arrayBuffer())).toEqual(file.chunks[0]);
  });
});

describe("deleting a file", () => {
  it("frees its space at once and empties its blobs in the background", async () => {
    const session = await createSession();
    const member = await join(session);
    const file = await declareFile(session.code, session.owner, CHUNK_SIZE + 5);
    const kept = await declareFile(session.code, session.owner, 500);
    await uploadAll(session.code, file);
    await uploadAll(session.code, kept);

    const notMine = await call("DELETE", routes.file(session.code, file.fileId), {
      ticket: member,
    });
    expect(notMine.status).toBe(403);

    expect(
      (await call("DELETE", routes.file(session.code, file.fileId), { ticket: session.owner }))
        .status,
    ).toBe(200);
    const state = await view(session.code, session.owner);
    expect(state.files.map((entry) => entry.id)).toEqual([kept.fileId]);
    expect(state.usage).toMatchObject({ files: 1, bytes: 500 + CHUNK_OVERHEAD_BYTES });

    expect(await runDurableObjectAlarm(env.SESSIONS.getByName(session.code))).toBe(true);
    expect(await drainPurges()).toEqual([]);
    const uid = await sessionUid(session.code);
    expect(await storedKeys(blobKeys.file(uid, file.fileId))).toEqual([]);
    expect(await storedKeys(blobKeys.file(uid, kept.fileId))).toHaveLength(2);
    // The session itself is untouched.
    expect((await view(session.code, session.owner)).state).toBe("active");
  });
});

describe("deleting several files at once", () => {
  function deleteFiles(code: string, ticket: string, fileIds: string[]): Promise<Response> {
    return call("POST", routes.deleteFiles(code), { ticket, json: { fileIds } });
  }

  it("frees their space and empties their blobs; files already gone are skipped", async () => {
    const session = await createSession();
    const member = await join(session);
    const one = await declareFile(session.code, session.owner, CHUNK_SIZE + 5);
    const two = await declareFile(session.code, session.owner, 300);
    const kept = await declareFile(session.code, session.owner, 500);
    const theirs = await declareFile(session.code, member, 700);
    for (const file of [one, two, kept, theirs]) await uploadAll(session.code, file);

    const gone = toHex(randomBytes(16));
    const answer = await deleteFiles(session.code, session.owner, [
      one.fileId,
      two.fileId,
      one.fileId,
      gone,
      theirs.fileId,
    ]);
    expect(answer.status).toBe(200);
    const state = await view(session.code, session.owner);
    expect(state.files.map((entry) => entry.id)).toEqual([kept.fileId]);
    expect(state.usage).toMatchObject({ files: 1, bytes: 500 + CHUNK_OVERHEAD_BYTES });

    expect(await runDurableObjectAlarm(env.SESSIONS.getByName(session.code))).toBe(true);
    expect(await drainPurges()).toEqual([]);
    const uid = await sessionUid(session.code);
    for (const file of [one, two, theirs]) {
      expect(await storedKeys(blobKeys.file(uid, file.fileId))).toEqual([]);
    }
    expect(await storedKeys(blobKeys.file(uid, kept.fileId))).toHaveLength(2);
  });

  it("deletes none when the device may not delete one of them", async () => {
    const session = await createSession();
    const member = await join(session);
    const own = await declareFile(session.code, member, 100);
    const owners = await declareFile(session.code, session.owner, 100);

    const refused = await deleteFiles(session.code, member, [own.fileId, owners.fileId]);
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe("OWNER_ONLY");
    expect((await view(session.code, member)).files).toHaveLength(2);

    // Its own files alone, a member may delete.
    expect((await deleteFiles(session.code, member, [own.fileId])).status).toBe(200);
    const left = (await view(session.code, member)).files.map((entry) => entry.id);
    expect(left).toEqual([owners.fileId]);
  });

  it("refuses an empty list, a list over the limit, and ids that are not file ids", async () => {
    const session = await createSession();
    const ids = Array.from({ length: MAX_FILES_PER_DELETE + 1 }, () => toHex(randomBytes(16)));
    for (const fileIds of [[], ids, ["../etc"]]) {
      const answer = await deleteFiles(session.code, session.owner, fileIds);
      expect(answer.status).toBe(422);
      expect(await errorCode(answer)).toBe("VALIDATION_FAILED");
    }
    // A list of files that are all gone already is no error.
    expect((await deleteFiles(session.code, session.owner, ids.slice(1))).status).toBe(200);
  });
});

describe("download limits", () => {
  it("do not exist unless the owner sets the session to end after some", async () => {
    // The older limit column is no longer read: setting it changes nothing.
    await setPlan("max_downloads", 1);
    try {
      const session = await createSession();
      const file = await declareFile(session.code, session.owner, 100);
      await uploadAll(session.code, file);

      const path = routes.download(session.code, file.fileId);
      for (let index = 0; index < 6; index++) {
        const device = await join(session);
        expect((await call("POST", path, { ticket: device })).status).toBe(200);
      }
      expect((await view(session.code, session.owner)).usage.downloads).toBe(6);
    } finally {
      await setPlan("max_downloads", 20);
    }
  });

  it("destroy a burn-after session when its last download completes", async () => {
    const session = await createSession({ burnAfterDownloads: 1 });
    const first = await join(session);
    const second = await join(session);
    const file = await declareFile(session.code, session.owner, 100);
    await uploadAll(session.code, file);

    const path = routes.download(session.code, file.fileId);
    expect((await call("POST", path, { ticket: first })).status).toBe(200);
    expect((await call("POST", path, { ticket: second })).status).toBe(403);
    // Still readable while the counted download runs.
    const chunk = await call("GET", routes.chunk(session.code, file.fileId, 0), { ticket: first });
    expect(chunk.status).toBe(200);
    await chunk.arrayBuffer();

    expect((await call("DELETE", path, { ticket: first })).status).toBe(200);
    const gone = await call("GET", routes.session(session.code), { ticket: session.owner });
    expect(gone.status).toBe(401);
  });
});
