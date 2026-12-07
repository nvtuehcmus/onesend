import type { Bytes, FileMeta, SessionKey } from "@onesend/shared/protocol";
import {
  CHUNK_OVERHEAD_BYTES,
  Codec,
  deriveMetaKey,
  fromBase64Url,
  fromHex,
  generateSessionKeyBytes,
  importSessionKey,
  openFileMeta,
  ProtocolError,
} from "@onesend/shared/protocol";
import { beforeEach, describe, expect, it } from "vitest";

import { chunkMemory, MemoryBudget } from "../budget";
import { downloadFile } from "../download";
import { ApiError, TransferError } from "../errors";
import type { UploadProgress } from "../upload";
import { uploadFile } from "../upload";
import { FakeServer, MemorySink } from "./fake-server";

const CHUNK = 64 * 1024;
const CODE = "12345678";
const TICKET = "ticket";

function text(bytes: number): Bytes {
  const line = "2026-12-01T10:00:00Z INFO request served status=200 path=/api/sessions\n";
  return new TextEncoder().encode(line.repeat(Math.ceil(bytes / line.length))).subarray(0, bytes);
}

/**
 * Makes chunk requests take `ms`, and records how many ran at once and how
 * much of `budget` was held whenever one started.
 */
function watchChunks(server: FakeServer, ms: number, budget?: MemoryBudget) {
  const seen = { now: 0, most: 0, mostHeld: 0 };
  const track = async <T>(work: () => Promise<T>): Promise<T> => {
    seen.now += 1;
    seen.most = Math.max(seen.most, seen.now);
    seen.mostHeld = Math.max(seen.mostHeld, budget?.used ?? 0);
    try {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return await work();
    } finally {
      seen.now -= 1;
    }
  };
  const put = server.putChunk.bind(server);
  const get = server.getChunk.bind(server);
  server.putChunk = (...args) => track(() => put(...args));
  server.getChunk = (...args) => track(() => get(...args));
  return seen;
}

function noise(bytes: number): Bytes {
  const out = new Uint8Array(bytes);
  for (let offset = 0; offset < bytes; offset += 65_536) {
    crypto.getRandomValues(out.subarray(offset, Math.min(bytes, offset + 65_536)));
  }
  return out;
}

async function metaOf(
  server: FakeServer,
  sessionKey: SessionKey,
  fileId: string,
): Promise<FileMeta> {
  const declaration = server.files.get(fileId)!.declaration;
  return openFileMeta(
    await deriveMetaKey(sessionKey),
    fromHex(fileId),
    fromBase64Url(declaration.meta),
  );
}

describe("upload and download", () => {
  let server: FakeServer;
  let sessionKey: SessionKey;

  beforeEach(async () => {
    server = new FakeServer();
    sessionKey = await importSessionKey(generateSessionKeyBytes());
  });

  async function upload(content: Bytes, name: string, extra: object = {}) {
    return uploadFile({
      api: server,
      code: CODE,
      ticket: TICKET,
      sessionKey,
      source: { blob: new Blob([content]), name, type: "", modified: 1_764_547_200_000 },
      chunkSize: CHUNK,
      retryBaseMs: 1,
      ...extra,
    });
  }

  async function download(fileId: string, extra: object = {}) {
    const stored = server.files.get(fileId)!;
    const sink = new MemorySink();
    await downloadFile({
      api: server,
      code: CODE,
      ticket: TICKET,
      sessionKey,
      entry: {
        id: fileId,
        chunks: stored.declaration.chunks,
        chunkSize: stored.declaration.chunkSize,
        uploading: false,
      },
      meta: await metaOf(server, sessionKey, fileId),
      sink,
      retryBaseMs: 1,
      ...extra,
    });
    return sink;
  }

  it("moves a file through sealed chunks and gets the same bytes back", async () => {
    const content = text(CHUNK * 7 + 123);
    const { fileId } = await upload(content, "server.log");
    const stored = server.files.get(fileId)!;
    expect(stored.chunks.size).toBe(8);

    const sink = await download(fileId);
    expect(sink.closed).toBe(true);
    expect(sink.bytes()).toEqual(content);
    expect(server.downloadsStarted).toBe(1);
    expect(server.downloadsCompleted).toBe(1);

    // The server holds no readable name and no plaintext.
    const meta = await metaOf(server, sessionKey, fileId);
    expect(meta).toMatchObject({ name: "server.log", size: content.length, chunkSize: CHUNK });
    const everything = Buffer.concat([...stored.chunks.values()]).toString("latin1");
    expect(everything).not.toContain("request served");
    expect(stored.declaration.meta).not.toContain("server");
  });

  it("compresses what shrinks and leaves the rest alone", async () => {
    const log = await upload(text(CHUNK * 4), "access.log");
    const logChunks = [...server.files.get(log.fileId)!.chunks.values()];
    expect(logChunks.every((chunk) => chunk[1] === Codec.DeflateRaw)).toBe(true);
    expect(logChunks.every((chunk) => chunk.length < CHUNK / 4)).toBe(true);

    const random = await upload(noise(CHUNK * 4), "random.bin");
    const randomChunks = [...server.files.get(random.fileId)!.chunks.values()];
    expect(randomChunks.every((chunk) => chunk[1] === Codec.None)).toBe(true);
    expect(randomChunks.every((chunk) => chunk.length === CHUNK + CHUNK_OVERHEAD_BYTES)).toBe(true);

    // Same content under a name that says "already compressed": not even sampled.
    const photo = await upload(text(CHUNK * 2), "holiday.jpg");
    const photoChunks = [...server.files.get(photo.fileId)!.chunks.values()];
    expect(photoChunks.every((chunk) => chunk[1] === Codec.None)).toBe(true);

    for (const { fileId } of [log, random, photo]) {
      let original: Bytes | null = null;
      if (fileId !== random.fileId) {
        if (fileId === log.fileId) original = text(CHUNK * 4);
        else original = text(CHUNK * 2);
      }
      const sink = await download(fileId);
      if (original) expect(sink.bytes()).toEqual(original);
      else expect(sink.bytes()).toHaveLength(CHUNK * 4);
    }
  });

  it("handles an empty file and a file smaller than one chunk", async () => {
    const empty = await upload(new Uint8Array(0), "empty.txt");
    expect(server.files.get(empty.fileId)!.chunks.size).toBe(1);
    expect((await download(empty.fileId)).bytes()).toHaveLength(0);

    const small = await upload(text(100), "note.txt");
    expect((await download(small.fileId)).bytes()).toEqual(text(100));
  });

  it("reports progress up to the full size", async () => {
    const seen: UploadProgress[] = [];
    const content = noise(CHUNK * 5 + 1);
    await upload(content, "data.bin", { onProgress: (p: UploadProgress) => seen.push(p) });
    const last = seen.at(-1)!;
    expect(last).toMatchObject({
      sentBytes: content.length,
      totalBytes: content.length,
      chunksDone: 6,
    });
    expect(seen.every((p) => p.sentBytes <= p.totalBytes)).toBe(true);
    for (let i = 1; i < seen.length; i++) {
      expect(seen[i]!.chunksDone).toBeGreaterThanOrEqual(seen[i - 1]!.chunksDone);
    }
  });

  it("resumes an interrupted upload without resending stored chunks", async () => {
    const content = noise(CHUNK * 10);
    const abort = new AbortController();
    let declared = "";
    const first = upload(content, "big.bin", {
      signal: abort.signal,
      concurrency: { start: 1, max: 1 },
      onDeclared: (fileId: string) => (declared = fileId),
      onProgress: (p: UploadProgress) => {
        if (p.chunksDone >= 4) abort.abort();
      },
    });
    await expect(first).rejects.toMatchObject({ code: "aborted" });
    const storedBefore = server.files.get(declared)!.chunks.size;
    expect(storedBefore).toBeGreaterThanOrEqual(4);
    expect(storedBefore).toBeLessThan(10);

    server.puts.length = 0;
    await upload(content, "big.bin", { resumeFileId: declared });
    expect(server.puts).toHaveLength(10 - storedBefore);
    expect((await download(declared)).bytes()).toEqual(content);
  });

  it("refuses to resume when the file no longer has the same shape", async () => {
    const { fileId } = await upload(noise(CHUNK * 3), "a.bin");
    await expect(upload(noise(CHUNK * 5), "a.bin", { resumeFileId: fileId })).rejects.toMatchObject(
      {
        code: "file_changed",
      },
    );
  });

  it("renews a grant before it runs out, and once more if the server says it expired", async () => {
    let clock = 1_000_000;
    server.now = () => clock;
    server.grantLifetimeMs = 30_000; // Below the renewal margin: renewed before the first chunk.
    await upload(noise(CHUNK * 3), "a.bin", {
      now: () => clock,
      concurrency: { start: 1, max: 1 },
    });
    expect(server.refreshes).toBeGreaterThanOrEqual(1);

    // The client believes the grant is fine, the server disagrees: one renewal, then success.
    server.refreshes = 0;
    server.grantLifetimeMs = 600_000;
    let skew = 0;
    const realNow = server.now;
    server.now = () => realNow() + skew;
    const second = upload(noise(CHUNK * 2), "b.bin", {
      now: () => clock,
      concurrency: { start: 1, max: 1 },
      onDeclared: () => (skew = 700_000),
    });
    await second;
    expect(server.refreshes).toBe(1);
    clock += 1;
  });

  it("retries a chunk after a network failure and gives up on a refusal", async () => {
    server.failPut = (index, attempt) => {
      if (index === 1 && attempt <= 2) return new TransferError("network", "connection reset");
      return null;
    };
    const content = noise(CHUNK * 3);
    const { fileId } = await upload(content, "retry.bin");
    expect((await download(fileId)).bytes()).toEqual(content);

    const refusing = new FakeServer();
    refusing.failPut = () => new ApiError(409, "CHUNK_REJECTED");
    await expect(
      uploadFile({
        api: refusing,
        code: CODE,
        ticket: TICKET,
        sessionKey,
        source: { blob: new Blob([noise(CHUNK)]), name: "x.bin", type: "", modified: null },
        chunkSize: CHUNK,
        retryBaseMs: 1,
      }),
    ).rejects.toMatchObject({ code: "CHUNK_REJECTED" });
  });

  it("detects a modified chunk, a swapped chunk and a missing chunk", async () => {
    const { fileId } = await upload(noise(CHUNK * 3), "a.bin");

    server.serve = (file, index) => {
      const chunk = file.chunks.get(index)!.slice();
      if (index === 1) chunk[100] = chunk[100]! ^ 1;
      return chunk;
    };
    await expect(download(fileId)).rejects.toSatisfy(
      (error: unknown) => error instanceof ProtocolError && error.code === "authentication_failed",
    );

    server.serve = (file, index) => {
      if (index === 0) return file.chunks.get(2);
      return file.chunks.get(index);
    };
    await expect(download(fileId)).rejects.toSatisfy(
      (error: unknown) => error instanceof ProtocolError && error.code === "authentication_failed",
    );

    server.serve = (file, index) => {
      if (index === 2) return undefined;
      return file.chunks.get(index);
    };
    await expect(download(fileId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("counts its progress even when the sink takes each chunk's buffer away", async () => {
    const content = noise(CHUNK * 3 + 77);
    const { fileId } = await upload(content, "photo.bin");
    const kept = new MemorySink();
    // As the service-worker sink does: the buffer moves to another thread,
    // which leaves the array here empty.
    kept.write = (bytes) => {
      kept.parts.push(bytes.slice());
      structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
      return Promise.resolve();
    };
    const seen: number[] = [];
    await download(fileId, {
      sink: kept,
      onProgress: (progress: { receivedBytes: number }) => seen.push(progress.receivedBytes),
    });
    expect(kept.bytes()).toEqual(content);
    expect(seen).toEqual([CHUNK, CHUNK * 2, CHUNK * 3, content.length]);
  });

  it("counts a chunk's bytes while they arrive, without ever going back", async () => {
    const content = noise(CHUNK * 3);
    const { fileId } = await upload(content, "slow-line.bin");
    const get = server.getChunk.bind(server);
    // Half of each chunk arrives before the rest.
    server.getChunk = (code, ticket, id, index, maxBytes, options) => {
      options?.onProgress?.((CHUNK + CHUNK_OVERHEAD_BYTES) / 2);
      return get(code, ticket, id, index, maxBytes, options);
    };
    const seen: number[] = [];
    await download(fileId, {
      concurrency: 1,
      onProgress: (progress: { receivedBytes: number }) => seen.push(progress.receivedBytes),
    });
    expect(seen[0]).toBe(CHUNK / 2);
    expect(seen.at(-1)).toBe(content.length);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
  });

  it("aborts the sink when a download fails", async () => {
    const { fileId } = await upload(noise(CHUNK * 3), "a.bin");
    server.serve = () => undefined;
    const stored = server.files.get(fileId)!;
    const sink = new MemorySink();
    await expect(
      downloadFile({
        api: server,
        code: CODE,
        ticket: TICKET,
        sessionKey,
        entry: { id: fileId, chunks: 3, chunkSize: CHUNK, uploading: false },
        meta: await metaOf(server, sessionKey, fileId),
        sink,
        retryBaseMs: 1,
      }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(sink.aborted).toBe(true);
    expect(sink.closed).toBe(false);
    expect(stored.chunks.size).toBe(3);
  });

  it("refuses a file whose description disagrees with its sealed metadata", async () => {
    const { fileId } = await upload(noise(CHUNK * 3), "a.bin");
    // The server claims the file is shorter than its sender said.
    await expect(
      download(fileId, { entry: { id: fileId, chunks: 2, chunkSize: CHUNK, uploading: false } }),
    ).rejects.toMatchObject({ code: "bad_response" });
  });

  it("waits for chunks the sender has not uploaded yet", async () => {
    const content = noise(CHUNK * 4);
    const { fileId } = await upload(content, "live.bin");
    const stored = server.files.get(fileId)!;
    // Hide the last two chunks, then let them "arrive" while the download runs.
    let visible = 2;
    server.serve = (file, index) => {
      if (index < visible) return file.chunks.get(index);
      return undefined;
    };
    setTimeout(() => (visible = 4), 40);

    const sink = await download(fileId, {
      entry: { id: fileId, chunks: stored.declaration.chunks, chunkSize: CHUNK, uploading: true },
      uploadPollMs: 10,
    });
    expect(sink.bytes()).toEqual(content);
  });

  it("holds only a few chunks while the sink is slow", async () => {
    const content = noise(CHUNK * 24);
    const { fileId } = await upload(content, "slow.bin");
    let fetched = 0;
    let written = 0;
    let maxAhead = 0;
    const original = server.serve;
    server.serve = (file, index) => {
      fetched += 1;
      maxAhead = Math.max(maxAhead, fetched - written);
      return original(file, index);
    };
    const stored = server.files.get(fileId)!;
    const sink = new MemorySink();
    sink.beforeWrite = async () => {
      await new Promise((resolve) => setTimeout(resolve, 2));
      written += 1;
    };
    await downloadFile({
      api: server,
      code: CODE,
      ticket: TICKET,
      sessionKey,
      entry: { id: fileId, chunks: stored.declaration.chunks, chunkSize: CHUNK, uploading: false },
      meta: await metaOf(server, sessionKey, fileId),
      sink,
      concurrency: 4,
    });
    expect(sink.bytes()).toEqual(content);
    // Four in flight plus the look-ahead margin, never the whole file.
    expect(maxAhead).toBeLessThanOrEqual(4 + 2 + 1);
  });

  describe("within a device's memory budget", () => {
    it("sends no more chunks at once than the budget holds", async () => {
      const budget = new MemoryBudget(chunkMemory(CHUNK) * 2);
      const seen = watchChunks(server, 3, budget);
      const content = noise(CHUNK * 12);
      // The concurrency would start at 4; the budget has room for 2.
      const { fileId } = await upload(content, "big.bin", { budget });
      expect(seen.most).toBe(2);
      expect(seen.mostHeld).toBeLessThanOrEqual(budget.limit);
      expect(budget.used).toBe(0);
      expect((await download(fileId)).bytes()).toEqual(content);
    });

    it("holds a downloaded chunk until the sink has written it", async () => {
      const content = noise(CHUNK * 16);
      const { fileId } = await upload(content, "slow.bin");
      const budget = new MemoryBudget(chunkMemory(CHUNK) * 2);
      const seen = watchChunks(server, 1, budget);
      let fetched = 0;
      let written = 0;
      let mostHeld = 0;
      const original = server.serve;
      server.serve = (file, index) => {
        fetched += 1;
        mostHeld = Math.max(mostHeld, fetched - written);
        return original(file, index);
      };
      const sink = await download(fileId, { budget, concurrency: 4 });
      expect(sink.bytes()).toEqual(content);
      expect(seen.most).toBeLessThanOrEqual(2);
      expect(budget.used).toBe(0);

      // Now with a slow sink: fetched but unwritten chunks stay within the budget.
      fetched = 0;
      const slow = new MemorySink();
      slow.beforeWrite = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        written += 1;
      };
      written = 0;
      mostHeld = 0;
      const stored = server.files.get(fileId)!;
      await downloadFile({
        api: server,
        code: CODE,
        ticket: TICKET,
        sessionKey,
        entry: {
          id: fileId,
          chunks: stored.declaration.chunks,
          chunkSize: CHUNK,
          uploading: false,
        },
        meta: await metaOf(server, sessionKey, fileId),
        sink: slow,
        concurrency: 4,
        budget,
      });
      expect(slow.bytes()).toEqual(content);
      expect(mostHeld).toBeLessThanOrEqual(2);
      expect(budget.used).toBe(0);
    });

    it("downloads chunks larger than the whole budget, one at a time", async () => {
      const content = noise(CHUNK * 6 + 77);
      const { fileId } = await upload(content, "large-chunks.bin");
      const budget = new MemoryBudget(CHUNK);
      const seen = watchChunks(server, 2, budget);
      const sink = await download(fileId, { budget, concurrency: 4 });
      expect(sink.bytes()).toEqual(content);
      expect(seen.most).toBe(1);
      expect(budget.used).toBe(0);
    });

    it("keeps uploads and downloads that run together within one budget", async () => {
      const first = noise(CHUNK * 9);
      const second = noise(CHUNK * 7 + 5);
      const a = await upload(first, "a.bin");
      const b = await upload(second, "b.bin");
      const budget = new MemoryBudget(chunkMemory(CHUNK) * 3);
      const seen = watchChunks(server, 2, budget);
      const third = noise(CHUNK * 8);
      const [uploaded, gotA, gotB] = await Promise.all([
        upload(third, "c.bin", { budget }),
        download(a.fileId, { budget }),
        download(b.fileId, { budget }),
      ]);
      expect(gotA.bytes()).toEqual(first);
      expect(gotB.bytes()).toEqual(second);
      expect(seen.most).toBeLessThanOrEqual(3);
      expect(seen.mostHeld).toBeLessThanOrEqual(budget.limit);
      expect(budget.used).toBe(0);
      expect((await download(uploaded.fileId)).bytes()).toEqual(third);
    });

    it("gives its room back when a transfer fails or is cancelled", async () => {
      const budget = new MemoryBudget(chunkMemory(CHUNK) * 4);
      const { fileId } = await upload(noise(CHUNK * 8), "a.bin");
      watchChunks(server, 1, budget);

      // A chunk that is not there: the download fails.
      const original = server.serve;
      server.serve = (file, index) => {
        if (index === 3) return undefined;
        return original(file, index);
      };
      await expect(download(fileId, { budget })).rejects.toBeInstanceOf(ApiError);
      expect(budget.used).toBe(0);
      server.serve = original;

      // A download cancelled while its sink is slow.
      const cancel = new AbortController();
      const stored = server.files.get(fileId)!;
      const slow = new MemorySink();
      slow.beforeWrite = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (slow.parts.length === 1) cancel.abort();
      };
      await expect(
        downloadFile({
          api: server,
          code: CODE,
          ticket: TICKET,
          sessionKey,
          entry: {
            id: fileId,
            chunks: stored.declaration.chunks,
            chunkSize: CHUNK,
            uploading: false,
          },
          meta: await metaOf(server, sessionKey, fileId),
          sink: slow,
          budget,
          signal: cancel.signal,
        }),
      ).rejects.toMatchObject({ code: "aborted" });
      expect(budget.used).toBe(0);

      // An upload cancelled half way.
      const stop = new AbortController();
      await expect(
        upload(noise(CHUNK * 10), "b.bin", {
          budget,
          signal: stop.signal,
          onProgress: (progress: UploadProgress) => {
            if (progress.chunksDone >= 3) stop.abort();
          },
        }),
      ).rejects.toMatchObject({ code: "aborted" });
      expect(budget.used).toBe(0);
    });
  });
});
