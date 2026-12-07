import { beforeAll, describe, expect, it } from "vitest";

import type { Bytes } from "../bytes";
import { concat, randomBytes } from "../bytes";
import {
  MAX_SEALED_THUMB_BYTES,
  MAX_THUMB_BYTES,
  MIN_SEALED_THUMB_BYTES,
  NONCE_BYTES,
  PROTOCOL_VERSION,
  TAG_BYTES,
  THUMB_PAD_BLOCK,
} from "../constants";
import { ProtocolError } from "../errors";
import type { SessionKey } from "../keys";
import {
  deriveFileKey,
  deriveThumbKey,
  generateFileId,
  generateSessionKeyBytes,
  importSessionKey,
} from "../keys";
import { pad } from "../padding";
import { openThumb, sealThumb } from "../thumb";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof ProtocolError && error.code === code,
  );
}

/** Bytes that begin like a JPEG. Sealing looks no further. */
function jpeg(length: number): Bytes {
  return concat(Uint8Array.of(0xff, 0xd8, 0xff), randomBytes(length - 3));
}

const OVERHEAD = 1 + NONCE_BYTES + TAG_BYTES;

describe("sealed thumbnails", () => {
  let sessionKey: SessionKey;
  let fileId: Bytes;
  let thumbKey: CryptoKey;

  beforeAll(async () => {
    sessionKey = await importSessionKey(generateSessionKeyBytes());
    fileId = generateFileId();
    thumbKey = await deriveThumbKey(sessionKey, fileId);
  });

  it("round-trip, up to the largest one", async () => {
    for (const length of [3, 1000, THUMB_PAD_BLOCK, 20_000, MAX_THUMB_BYTES]) {
      const picture = jpeg(length);
      const sealed = await sealThumb(thumbKey, fileId, picture);
      expect(sealed.length).toBeGreaterThanOrEqual(MIN_SEALED_THUMB_BYTES);
      expect(sealed.length).toBeLessThanOrEqual(MAX_SEALED_THUMB_BYTES);
      expect(await openThumb(thumbKey, fileId, sealed)).toEqual(picture);
    }
    // What the server refuses to be sent more than.
    expect(MAX_SEALED_THUMB_BYTES).toBe(53_277);
  });

  it("say little about the picture by their size", async () => {
    const plain = await sealThumb(thumbKey, fileId, jpeg(4_100));
    const detailed = await sealThumb(thumbKey, fileId, jpeg(8_000));
    expect(plain.length).toBe(OVERHEAD + 2 * THUMB_PAD_BLOCK);
    expect(detailed.length).toBe(plain.length);
  });

  it("belong to one file of one session", async () => {
    const sealed = await sealThumb(thumbKey, fileId, jpeg(500));
    // Another file's id, even under this file's key.
    await expectCode(openThumb(thumbKey, generateFileId(), sealed), "authentication_failed");
    const other = generateFileId();
    const otherFile = await deriveThumbKey(sessionKey, other);
    await expectCode(openThumb(otherFile, other, sealed), "authentication_failed");
    const otherSession = await importSessionKey(generateSessionKeyBytes());
    const foreign = await deriveThumbKey(otherSession, fileId);
    await expectCode(openThumb(foreign, fileId, sealed), "authentication_failed");
    // The key of the file's chunks is another one.
    const chunkKey = await deriveFileKey(sessionKey, fileId);
    await expectCode(openThumb(chunkKey, fileId, sealed), "authentication_failed");
  });

  it("detect any change", async () => {
    const sealed = await sealThumb(thumbKey, fileId, jpeg(500));
    for (const index of [1, 12, 13, sealed.length - 1]) {
      const changed = sealed.slice();
      changed[index] = changed[index]! ^ 0x01;
      await expectCode(openThumb(thumbKey, fileId, changed), "authentication_failed");
    }
  });

  it("are JPEGs, small ones, and nothing else", async () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    await expectCode(sealThumb(thumbKey, fileId, png), "bad_argument");
    await expectCode(sealThumb(thumbKey, fileId, new Uint8Array(0)), "bad_argument");
    await expectCode(sealThumb(thumbKey, fileId, jpeg(MAX_THUMB_BYTES + 1)), "bad_argument");

    // Another client of the session may seal what this one would not.
    const nonce = randomBytes(NONCE_BYTES);
    const aad = concat(new TextEncoder().encode("onesend/v1/thumb"), Uint8Array.of(1), fileId);
    for (const content of [png, new TextEncoder().encode("<svg onload=alert(1)>")]) {
      const body = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv: nonce, additionalData: aad },
        thumbKey,
        pad(content, THUMB_PAD_BLOCK),
      );
      const sealed = concat(Uint8Array.of(PROTOCOL_VERSION), nonce, new Uint8Array(body));
      await expectCode(openThumb(thumbKey, fileId, sealed), "bad_format");
    }
  });

  it("refuse unknown versions and impossible lengths", async () => {
    const sealed = await sealThumb(thumbKey, fileId, jpeg(500));
    const future = sealed.slice();
    future[0] = PROTOCOL_VERSION + 1;
    await expectCode(openThumb(thumbKey, fileId, future), "unsupported_version");
    await expectCode(
      openThumb(thumbKey, fileId, sealed.slice(0, MIN_SEALED_THUMB_BYTES - 1)),
      "bad_format",
    );
    await expectCode(
      openThumb(thumbKey, fileId, new Uint8Array(MAX_SEALED_THUMB_BYTES + 1)),
      "bad_format",
    );
    await expectCode(openThumb(thumbKey, fileId.slice(1), sealed), "bad_argument");
    await expectCode(deriveThumbKey(sessionKey, fileId.slice(1)), "bad_argument");
  });
});
