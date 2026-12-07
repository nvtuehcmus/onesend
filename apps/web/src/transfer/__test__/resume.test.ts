import { createHash } from "node:crypto";

import type { Bytes, SessionKey } from "@onesend/shared/protocol";
import { generateSessionKeyBytes, importSessionKey } from "@onesend/shared/protocol";
import { beforeEach, describe, expect, it } from "vitest";

import { ApiError } from "../errors";
import type { KeptUpload } from "../resume";
import { checkSameFile, isHeld } from "../resume";
import type { UploadJournal } from "../upload";
import { uploadFile } from "../upload";
import { FakeServer } from "./fake-server";

const CHUNK = 64 * 1024;
const CODE = "12345678";
const TICKET = "ticket";
const MODIFIED = 1_764_547_200_000;

function noise(bytes: number): Bytes {
  const out = new Uint8Array(bytes);
  for (let offset = 0; offset < bytes; offset += 65_536) {
    crypto.getRandomValues(out.subarray(offset, Math.min(bytes, offset + 65_536)));
  }
  return out;
}

function sha256(bytes: Bytes): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function hex(bytes: Bytes): string {
  return Buffer.from(bytes).toString("hex");
}

/** A journal that keeps everything in memory, as the page keeps it in IndexedDB. */
class MemoryJournal implements UploadJournal {
  readonly digests = new Map<number, Bytes>();
  declaredWith: { fileId: string; chunkSize: number; chunks: number } | null = null;

  declared(fileId: string, chunkSize: number, chunks: number): Promise<void> {
    this.declaredWith = { fileId, chunkSize, chunks };
    return Promise.resolve();
  }

  chunk(index: number, digest: Bytes): Promise<void> {
    this.digests.set(index, digest);
    return Promise.resolve();
  }
}

describe("resuming an upload after the page is gone", () => {
  let server: FakeServer;
  let sessionKey: SessionKey;

  beforeEach(async () => {
    server = new FakeServer();
    sessionKey = await importSessionKey(generateSessionKeyBytes());
  });

  function upload(content: Bytes, extra: object = {}) {
    return uploadFile({
      api: server,
      code: CODE,
      ticket: TICKET,
      sessionKey,
      source: { blob: new Blob([content]), name: "film.mov", type: "", modified: MODIFIED },
      chunkSize: CHUNK,
      retryBaseMs: 1,
      concurrency: { start: 1, max: 1 },
      ...extra,
    });
  }

  /** Uploads `content` until the server refuses chunk `stopAt`, as a page that is closed then. */
  async function cutShort(content: Bytes, stopAt: number) {
    const journal = new MemoryJournal();
    server.failPut = (index) => {
      if (index === stopAt) return new ApiError(400, "BAD_REQUEST");
      return null;
    };
    await expect(upload(content, { journal })).rejects.toBeInstanceOf(ApiError);
    server.failPut = () => null;
    const fileId = journal.declaredWith!.fileId;
    const kept: KeptUpload = {
      size: content.length,
      modified: MODIFIED,
      chunkSize: CHUNK,
      chunks: journal.declaredWith!.chunks,
      digests: journal.digests,
    };
    return { fileId, kept, journal };
  }

  function check(fileId: string, kept: KeptUpload, blob: Blob, modified = MODIFIED) {
    return checkSameFile({ api: server, code: CODE, ticket: TICKET, fileId, blob, modified, kept });
  }

  it("keeps each chunk's SHA-256 before the chunk is sent", async () => {
    const content = noise(CHUNK * 3 + 100);
    const journal = new MemoryJournal();
    const keptBeforeSending: boolean[] = [];
    server.failPut = (index) => {
      keptBeforeSending.push(journal.digests.has(index));
      return null;
    };
    const { fileId } = await upload(content, { journal });

    expect(journal.declaredWith).toEqual({ fileId, chunkSize: CHUNK, chunks: 4 });
    expect(keptBeforeSending).toEqual([true, true, true, true]);
    for (let index = 0; index < 4; index++) {
      const plain = content.subarray(index * CHUNK, Math.min(content.length, (index + 1) * CHUNK));
      expect(hex(journal.digests.get(index)!)).toBe(sha256(plain));
    }
  });

  it("hashes only when a journal is given", async () => {
    const { fileId } = await upload(noise(CHUNK * 2));
    expect(server.files.get(fileId)!.chunks.size).toBe(2);
  });

  it("goes on with the same file, sending only the chunks the server does not hold", async () => {
    const content = noise(CHUNK * 6);
    const { fileId, kept } = await cutShort(content, 3);
    expect(server.files.get(fileId)!.chunks.size).toBe(3);

    const progress: [number, number][] = [];
    await checkSameFile({
      api: server,
      code: CODE,
      ticket: TICKET,
      fileId,
      blob: new Blob([content]),
      modified: MODIFIED,
      kept,
      onProgress: (checked, total) => progress.push([checked, total]),
    });
    expect(progress.at(0)).toEqual([0, CHUNK * 3]);
    expect(progress.at(-1)).toEqual([CHUNK * 3, CHUNK * 3]);

    server.puts.length = 0;
    const journal = new MemoryJournal();
    await upload(content, { resumeFileId: fileId, journal });
    expect(server.puts.sort()).toEqual([3, 4, 5]);
    // A resumed upload declares nothing, and keeps the hashes of what it sends.
    expect(journal.declaredWith).toBeNull();
    expect([...journal.digests.keys()].sort()).toEqual([3, 4, 5]);
    expect(server.files.get(fileId)!.chunks.size).toBe(6);
  });

  it("refuses a file with one byte changed in a chunk the server holds", async () => {
    const content = noise(CHUNK * 6);
    const { fileId, kept } = await cutShort(content, 4);
    const changed = content.slice();
    changed[CHUNK * 2 + 17] = changed[CHUNK * 2 + 17]! ^ 0x01;

    server.puts.length = 0;
    await expect(check(fileId, kept, new Blob([changed]))).rejects.toMatchObject({
      code: "not_same_file",
    });
    expect(server.puts).toEqual([]);
  });

  it("refuses another size or another modified time before reading anything", async () => {
    const content = noise(CHUNK * 4);
    const { fileId, kept } = await cutShort(content, 2);
    let asked = 0;
    const status = server.uploadStatus.bind(server);
    server.uploadStatus = (...args) => {
      asked += 1;
      return status(...args);
    };

    await expect(check(fileId, kept, new Blob([content.subarray(1)]))).rejects.toMatchObject({
      code: "not_same_file",
    });
    await expect(check(fileId, kept, new Blob([content]), MODIFIED + 1)).rejects.toMatchObject({
      code: "not_same_file",
    });
    expect(asked).toBe(0);
  });

  it("cannot vouch for a chunk the server holds but whose hash was not kept", async () => {
    const content = noise(CHUNK * 4);
    const { fileId, kept } = await cutShort(content, 3);
    const digests = new Map(kept.digests);
    digests.delete(1);
    await expect(check(fileId, { ...kept, digests }, new Blob([content]))).rejects.toMatchObject({
      code: "unverifiable",
    });
  });

  it("reads the server's bitmap lowest bit first", () => {
    const committed = new Uint8Array([0b0000_0101, 0b1000_0000]);
    const held = [];
    for (let index = 0; index < 16; index++) if (isHeld(committed, index)) held.push(index);
    expect(held).toEqual([0, 2, 15]);
    expect(isHeld(committed, 40)).toBe(false);
  });
});
