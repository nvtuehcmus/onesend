import { beforeAll, describe, expect, it } from "vitest";

import type { Bytes } from "../bytes";
import { MAX_SEALED_META_BYTES, META_PAD_BLOCK, PROTOCOL_VERSION } from "../constants";
import { ProtocolError } from "../errors";
import { deriveMetaKey, generateFileId, generateSessionKeyBytes, importSessionKey } from "../keys";
import type { FileMeta } from "../meta";
import { openFileMeta, openMeta, parseFileMeta, sealFileMeta, sealMeta } from "../meta";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof ProtocolError && error.code === code,
  );
}

const meta: FileMeta = {
  name: "Báo cáo quý 4 – bản cuối.pdf",
  type: "application/pdf",
  size: 12_345_678,
  modified: 1_764_547_200_000,
  chunkSize: 8 * 1024 * 1024,
};

describe("sealed metadata", () => {
  let metaKey: CryptoKey;
  let fileId: Bytes;

  beforeAll(async () => {
    metaKey = await deriveMetaKey(await importSessionKey(generateSessionKeyBytes()));
    fileId = generateFileId();
  });

  it("round-trips a file record", async () => {
    const sealed = await sealFileMeta(metaKey, fileId, meta);
    expect(await openFileMeta(metaKey, fileId, sealed)).toEqual(meta);
  });

  it("hides the length of the name behind padding", async () => {
    const short = await sealFileMeta(metaKey, fileId, { ...meta, name: "a.txt" });
    const longer = await sealFileMeta(metaKey, fileId, { ...meta, name: "a-much-longer-name.txt" });
    expect(short.length).toBe(longer.length);
    // version + nonce + padded JSON + tag
    expect((short.length - 1 - 12 - 16) % META_PAD_BLOCK).toBe(0);
  });

  it("binds a record to its file", async () => {
    const sealed = await sealFileMeta(metaKey, fileId, meta);
    await expectCode(openFileMeta(metaKey, generateFileId(), sealed), "authentication_failed");
  });

  it("rejects modified bytes and other keys", async () => {
    const sealed = await sealFileMeta(metaKey, fileId, meta);
    for (const offset of [1, 13, sealed.length - 1]) {
      const tampered = sealed.slice();
      tampered[offset] = tampered[offset]! ^ 0x80;
      await expectCode(openFileMeta(metaKey, fileId, tampered), "authentication_failed");
    }
    const otherKey = await deriveMetaKey(await importSessionKey(generateSessionKeyBytes()));
    await expectCode(openFileMeta(otherKey, fileId, sealed), "authentication_failed");
  });

  it("refuses unknown versions and impossible lengths", async () => {
    const sealed = await sealFileMeta(metaKey, fileId, meta);
    const future = sealed.slice();
    future[0] = PROTOCOL_VERSION + 1;
    await expectCode(openFileMeta(metaKey, fileId, future), "unsupported_version");
    await expectCode(openFileMeta(metaKey, fileId, sealed.slice(0, 20)), "bad_format");
    await expectCode(
      openFileMeta(metaKey, fileId, new Uint8Array(MAX_SEALED_META_BYTES + 1)),
      "bad_format",
    );
  });

  it("refuses to seal a record that is too large", async () => {
    await expectCode(
      sealMeta(metaKey, "file", fileId, { blob: "x".repeat(MAX_SEALED_META_BYTES) }),
      "bad_argument",
    );
  });

  it("validates what another participant wrote", async () => {
    const rejected: unknown[] = [
      null,
      "text",
      { ...meta, v: 1, name: "" },
      { ...meta, v: 1, name: "x".repeat(1025) },
      { ...meta, v: 1, size: -1 },
      { ...meta, v: 1, size: 1.5 },
      { ...meta, v: 1, size: "12" },
      { ...meta, v: 1, modified: "yesterday" },
      { ...meta, v: 1, chunkSize: 1000 },
      { ...meta, v: 1, type: 7 },
    ];
    for (const value of rejected) {
      const sealed = await sealMeta(metaKey, "file", fileId, value);
      await expectCode(openFileMeta(metaKey, fileId, sealed), "bad_format");
    }
    const future = await sealMeta(metaKey, "file", fileId, { ...meta, v: 2 });
    await expectCode(openFileMeta(metaKey, fileId, future), "unsupported_version");
  });

  it("keeps only the known fields", () => {
    const parsed = parseFileMeta({ ...meta, v: 1, extra: "ignored" });
    expect(parsed).toEqual(meta);
  });

  it("opens generic records too", async () => {
    const sealed = await sealMeta(metaKey, "file", fileId, { hello: "xin chào" });
    expect(await openMeta(metaKey, "file", fileId, sealed)).toEqual({ hello: "xin chào" });
  });
});
