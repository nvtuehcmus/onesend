import type { Bytes, SessionKey } from "@onesend/shared/protocol";
import {
  deriveMetaKey,
  fromBase64Url,
  fromHex,
  generateSessionKeyBytes,
  importSessionKey,
  openFileMeta,
} from "@onesend/shared/protocol";
import { beforeEach, describe, expect, it } from "vitest";

import { ApiError, TransferError } from "../errors";
import { SealedFile } from "../reader";
import { uploadFile } from "../upload";
import { FakeServer } from "./fake-server";

const CHUNK = 64 * 1024;

function noise(bytes: number): Bytes {
  const out = new Uint8Array(bytes);
  for (let offset = 0; offset < bytes; offset += 65_536) {
    crypto.getRandomValues(out.subarray(offset, Math.min(bytes, offset + 65_536)));
  }
  return out;
}

describe("reading a stored file at any place", () => {
  let server: FakeServer;
  let sessionKey: SessionKey;
  /** The chunks asked for, in order. */
  let asked: number[];

  beforeEach(async () => {
    server = new FakeServer();
    sessionKey = await importSessionKey(generateSessionKeyBytes());
    asked = [];
    const get = server.getChunk.bind(server);
    server.getChunk = (...args) => {
      asked.push(args[3]);
      return get(...args);
    };
  });

  async function store(content: Bytes, extra: object = {}): Promise<SealedFile> {
    const { fileId } = await uploadFile({
      api: server,
      code: "12345678",
      ticket: "ticket",
      sessionKey,
      source: { blob: new Blob([content]), name: "phim.mp4", type: "", modified: 1 },
      chunkSize: CHUNK,
      retryBaseMs: 1,
    });
    const { declaration } = server.files.get(fileId)!;
    const meta = await openFileMeta(
      await deriveMetaKey(sessionKey),
      fromHex(fileId),
      fromBase64Url(declaration.meta),
    );
    return new SealedFile({
      api: server,
      code: "12345678",
      ticket: "ticket",
      sessionKey,
      entry: { id: fileId, chunks: declaration.chunks, chunkSize: declaration.chunkSize },
      meta,
      retryBaseMs: 1,
      ...extra,
    });
  }

  it("fetches only the chunks that hold the bytes asked for", async () => {
    const content = noise(CHUNK * 6 + 100);
    const file = await store(content);
    expect(file.size).toBe(content.length);

    expect(await file.read(CHUNK * 3 + 10, CHUNK * 3 + 30)).toEqual(
      content.slice(CHUNK * 3 + 10, CHUNK * 3 + 30),
    );
    expect(asked).toEqual([3]);

    // Across the edge of two chunks, one of them kept from before.
    expect(await file.read(CHUNK * 4 - 5, CHUNK * 4 + 5)).toEqual(
      content.slice(CHUNK * 4 - 5, CHUNK * 4 + 5),
    );
    expect(asked).toEqual([3, 4]);

    // Past the end, only what there is.
    expect(await file.read(CHUNK * 6 + 90, CHUNK * 99)).toEqual(content.slice(CHUNK * 6 + 90));
    expect(await file.read(CHUNK * 99, CHUNK * 100)).toHaveLength(0);
    expect(await file.read(50, 10)).toHaveLength(0);
  });

  it("hands out copies: what a caller does to them changes nothing here", async () => {
    const content = noise(CHUNK);
    const file = await store(content);
    const first = await file.read(0, 100);
    first.fill(0);
    expect(await file.read(0, 100)).toEqual(content.slice(0, 100));
    expect(asked).toEqual([0]);
  });

  it("keeps the chunks read last, and only a few", async () => {
    const file = await store(noise(CHUNK * 5), { keep: 2 });
    for (const index of [0, 1, 0, 2, 0, 1]) await file.read(index * CHUNK, index * CHUNK + 1);
    // 0 was read again and again, so 1 was the one let go.
    expect(asked).toEqual([0, 1, 2, 1]);
  });

  it("fetches a chunk once for reads that want it at the same time", async () => {
    const content = noise(CHUNK * 2);
    const file = await store(content);
    const [a, b] = await Promise.all([file.read(0, 10), file.read(20, 30)]);
    expect(a).toEqual(content.slice(0, 10));
    expect(b).toEqual(content.slice(20, 30));
    expect(asked).toEqual([0]);
  });

  it("stops fetching once nobody waits, and fetches again when asked again", async () => {
    const content = noise(CHUNK * 2);
    const file = await store(content);
    const signals: AbortSignal[] = [];
    let slow = true;
    const get = server.getChunk.bind(server);
    server.getChunk = (...args) => {
      const signal = args[5]?.signal;
      if (signal) signals.push(signal);
      if (!slow) return get(...args);
      return new Promise((_, reject) => {
        signal?.addEventListener("abort", () =>
          reject(new TransferError("aborted", "the request was cancelled")),
        );
      });
    };
    const one = new AbortController();
    const two = new AbortController();
    const first = file.read(0, 10, one.signal);
    const second = file.read(5, 15, two.signal);
    one.abort();
    await expect(first).rejects.toMatchObject({ code: "aborted" });
    await Promise.resolve();
    expect(signals[0]?.aborted).toBe(false);
    two.abort();
    await expect(second).rejects.toMatchObject({ code: "aborted" });
    expect(signals[0]?.aborted).toBe(true);

    slow = false;
    expect(await file.read(0, 10)).toEqual(content.slice(0, 10));
    // Cancelled before it began: nothing is fetched for it.
    await expect(file.read(CHUNK, CHUNK + 1, one.signal)).rejects.toMatchObject({
      code: "aborted",
    });
  });

  it("gives the whole file as the type asked for, and tells how far it is", async () => {
    const content = noise(CHUNK * 3 + 7);
    const file = await store(content);
    const seen: number[] = [];
    const blob = await file.whole("image/png", { onProgress: (bytes) => seen.push(bytes) });
    expect(blob.type).toBe("image/png");
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(content);
    expect(seen.at(-1)).toBe(content.length);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);

    const empty = await store(new Uint8Array(0));
    expect((await empty.whole("image/png")).size).toBe(0);
  });

  it("stops everything when it is closed", async () => {
    const file = await store(noise(CHUNK * 2));
    server.getChunk = (...args) =>
      new Promise((_, reject) => {
        args[5]?.signal?.addEventListener("abort", () =>
          reject(new TransferError("aborted", "the request was cancelled")),
        );
      });
    const part = file.read(0, 10);
    const whole = file.whole("image/png");
    await Promise.resolve();
    file.close();
    await expect(part).rejects.toMatchObject({ code: "aborted" });
    await expect(whole).rejects.toMatchObject({ code: "aborted" });
  });

  it("refuses bytes that were changed, and tries again next time", async () => {
    const content = noise(CHUNK * 2);
    const file = await store(content);
    const honest = server.serve;
    server.serve = (stored, index) => {
      const chunk = honest(stored, index)?.slice();
      if (chunk) chunk[100] = chunk[100]! ^ 1;
      return chunk;
    };
    await expect(file.read(0, 10)).rejects.toMatchObject({ code: "authentication_failed" });
    server.serve = honest;
    expect(await file.read(0, 10)).toEqual(content.slice(0, 10));

    server.serve = () => undefined;
    await expect(file.read(CHUNK, CHUNK + 1)).rejects.toBeInstanceOf(ApiError);
  });

  it("refuses a file whose description disagrees with its sealed metadata", async () => {
    await expect(
      store(noise(CHUNK * 2), { entry: { id: "00".repeat(16), chunks: 3, chunkSize: CHUNK } }),
    ).rejects.toMatchObject({ code: "bad_response" });
  });
});
