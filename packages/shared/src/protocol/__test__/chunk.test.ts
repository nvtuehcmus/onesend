import { beforeAll, describe, expect, it } from "vitest";

import type { Bytes } from "../bytes";
import { equalBytes, randomBytes, utf8 } from "../bytes";
import type { ChunkPosition } from "../chunk";
import { openChunk, sealChunk } from "../chunk";
import { CHUNK_OVERHEAD_BYTES, Codec, PROTOCOL_VERSION } from "../constants";
import { ProtocolError } from "../errors";
import { chunkCount, chunkRange, isValidChunkSize, sealedChunkLimit } from "../files";
import { deriveFileKey, generateFileId, generateSessionKeyBytes, importSessionKey } from "../keys";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof ProtocolError && error.code === code,
  );
}

describe("chunk sealing", () => {
  let fileId: Bytes;
  let fileKey: CryptoKey;
  let position: ChunkPosition;
  const payload = utf8("the quick brown fox jumps over the lazy dog");

  beforeAll(async () => {
    const sessionKey = await importSessionKey(generateSessionKeyBytes());
    fileId = generateFileId();
    fileKey = await deriveFileKey(sessionKey, fileId);
    position = { fileId, index: 3, final: false };
  });

  it("round-trips every codec, an empty payload and the final flag", async () => {
    for (const codec of Object.values(Codec)) {
      for (const final of [false, true]) {
        for (const data of [payload, new Uint8Array(0)]) {
          const at = { fileId, index: 9, final };
          const sealed = await sealChunk(fileKey, at, codec, data);
          expect(sealed.length).toBe(data.length + CHUNK_OVERHEAD_BYTES);
          expect(sealed[0]).toBe(PROTOCOL_VERSION);
          expect(sealed[1]).toBe(codec);
          const opened = await openChunk(fileKey, at, sealed);
          expect(opened.codec).toBe(codec);
          expect(equalBytes(opened.payload, data)).toBe(true);
        }
      }
    }
  });

  it("never produces the same bytes twice for the same input", async () => {
    const a = await sealChunk(fileKey, position, Codec.None, payload);
    const b = await sealChunk(fileKey, position, Codec.None, payload);
    expect(equalBytes(a, b)).toBe(false);
  });

  it("rejects any modified byte", async () => {
    const sealed = await sealChunk(fileKey, position, Codec.None, payload);
    // Nonce, ciphertext and tag: flipping one bit anywhere must fail authentication.
    for (const offset of [
      2,
      13,
      14,
      20,
      sealed.length - 17,
      sealed.length - 16,
      sealed.length - 1,
    ]) {
      const tampered = sealed.slice();
      tampered[offset] = tampered[offset]! ^ 0x01;
      await expectCode(openChunk(fileKey, position, tampered), "authentication_failed");
    }
  });

  it("authenticates the codec byte", async () => {
    const sealed = await sealChunk(fileKey, position, Codec.None, payload);
    const relabelled = sealed.slice();
    relabelled[1] = Codec.Zstd;
    await expectCode(openChunk(fileKey, position, relabelled), "authentication_failed");
  });

  it("refuses unknown versions and codecs before decrypting", async () => {
    const sealed = await sealChunk(fileKey, position, Codec.None, payload);
    const future = sealed.slice();
    future[0] = PROTOCOL_VERSION + 1;
    await expectCode(openChunk(fileKey, position, future), "unsupported_version");
    const odd = sealed.slice();
    odd[1] = 9;
    await expectCode(openChunk(fileKey, position, odd), "unsupported_version");
    await expectCode(openChunk(fileKey, position, sealed.slice(0, 29)), "bad_format");
  });

  it("binds a chunk to its file, its index and the final flag", async () => {
    const sealed = await sealChunk(fileKey, position, Codec.None, payload);
    const elsewhere: ChunkPosition[] = [
      { ...position, index: position.index + 1 },
      { ...position, final: true },
      { ...position, fileId: generateFileId() },
    ];
    for (const other of elsewhere) {
      await expectCode(openChunk(fileKey, other, sealed), "authentication_failed");
    }
  });

  it("fails under another file's key", async () => {
    const sessionKey = await importSessionKey(generateSessionKeyBytes());
    const otherKey = await deriveFileKey(sessionKey, fileId);
    const sealed = await sealChunk(fileKey, position, Codec.None, payload);
    await expectCode(openChunk(otherKey, position, sealed), "authentication_failed");
  });

  it("gives each file of a session its own key", async () => {
    const sessionKey = await importSessionKey(generateSessionKeyBytes());
    const first = generateFileId();
    const second = generateFileId();
    const sealed = await sealChunk(
      await deriveFileKey(sessionKey, first),
      { fileId: first, index: 0, final: true },
      Codec.None,
      payload,
    );
    // Same position data, but the key of another file: must not open.
    await expectCode(
      openChunk(
        await deriveFileKey(sessionKey, second),
        { fileId: first, index: 0, final: true },
        sealed,
      ),
      "authentication_failed",
    );
  });

  it("validates its arguments", async () => {
    await expectCode(
      sealChunk(fileKey, { fileId: randomBytes(8), index: 0, final: true }, Codec.None, payload),
      "bad_argument",
    );
    await expectCode(
      sealChunk(fileKey, { fileId, index: -1, final: true }, Codec.None, payload),
      "bad_argument",
    );
  });
});

describe("chunk arithmetic", () => {
  const MiB = 1024 * 1024;

  it("accepts only powers of two between 64 KiB and 64 MiB", () => {
    expect(isValidChunkSize(64 * 1024)).toBe(true);
    expect(isValidChunkSize(8 * MiB)).toBe(true);
    expect(isValidChunkSize(64 * MiB)).toBe(true);
    for (const bad of [0, 1, 32 * 1024, 8 * MiB + 1, 3 * MiB, 128 * MiB, 1.5, -8 * MiB]) {
      expect(isValidChunkSize(bad), String(bad)).toBe(false);
    }
  });

  it("gives an empty file one final chunk", () => {
    expect(chunkCount(0, 8 * MiB)).toBe(1);
    expect(chunkRange(0, 0, 8 * MiB)).toEqual({ start: 0, end: 0, final: true });
  });

  it("splits files on chunk boundaries", () => {
    expect(chunkCount(1, 8 * MiB)).toBe(1);
    expect(chunkCount(8 * MiB, 8 * MiB)).toBe(1);
    expect(chunkCount(8 * MiB + 1, 8 * MiB)).toBe(2);
    expect(chunkRange(0, 8 * MiB + 1, 8 * MiB)).toEqual({ start: 0, end: 8 * MiB, final: false });
    expect(chunkRange(1, 8 * MiB + 1, 8 * MiB)).toEqual({
      start: 8 * MiB,
      end: 8 * MiB + 1,
      final: true,
    });
    expect(() => chunkRange(2, 8 * MiB + 1, 8 * MiB)).toThrow(ProtocolError);
  });

  it("bounds the size of a sealed chunk", () => {
    expect(sealedChunkLimit(8 * MiB)).toBe(8 * MiB + 30);
  });
});
