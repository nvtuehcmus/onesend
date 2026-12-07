/**
 * Cross-checks against an independent implementation: Node's OpenSSL-backed
 * `node:crypto`. Each test rebuilds a key or opens a record from the written
 * specification (docs/PROTOCOL.md) without calling the code under test, so a
 * mistake in a label, a field order or a parameter shows up here.
 */
import { argon2Sync, createDecipheriv, createHash, hkdfSync } from "node:crypto";

import { describe, expect, it } from "vitest";

import { randomBytes, u32be, utf8 } from "../bytes";
import { sealChunk } from "../chunk";
import { Codec } from "../constants";
import type { PasswordKdf } from "../kdf";
import { accessVerifier, deriveLinkAccess, derivePasswordAccess } from "../kdf";
import {
  deriveFileKey,
  deriveMetaKey,
  deriveNoteKey,
  deriveThumbKey,
  generateFileId,
  generateSessionKeyBytes,
  importSessionKey,
} from "../keys";
import { sealFileMeta } from "../meta";
import { sealNote } from "../note";
import { createLinkSlot } from "../slot";
import { sealThumb } from "../thumb";
import { argon2id, MIN_COST } from "./argon2";

const NO_SALT = Buffer.alloc(0);

function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, length = 32): Buffer {
  return Buffer.from(hkdfSync("sha256", ikm, salt, info, length));
}

function gcmOpen(key: Buffer, nonce: Uint8Array, aad: Uint8Array, sealed: Uint8Array): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAAD(aad);
  decipher.setAuthTag(sealed.subarray(sealed.length - 16));
  return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
}

describe("interoperability with an independent implementation", () => {
  it("opens a sealed chunk from the specification alone", async () => {
    const sessionKeyBytes = generateSessionKeyBytes();
    const independentKey = hkdf(sessionKeyBytes, generateFileId(), "onesend/v1/file-key");
    expect(independentKey.length).toBe(32);

    const fileId = generateFileId();
    const fileKeyBytes = hkdf(sessionKeyBytes, fileId, "onesend/v1/file-key");
    const payload = randomBytes(1000);

    const fileKey = await deriveFileKey(await importSessionKey(sessionKeyBytes), fileId);
    const sealed = await sealChunk(
      fileKey,
      { fileId, index: 258, final: true },
      Codec.Zstd,
      payload,
    );

    const aad = Buffer.concat([
      utf8("onesend/v1/chunk"),
      fileId,
      u32be(258),
      Uint8Array.of(1 /* final */, 1 /* version */, 2 /* codec */),
    ]);
    expect(sealed[0]).toBe(1);
    expect(sealed[1]).toBe(2);
    const opened = gcmOpen(fileKeyBytes, sealed.subarray(2, 14), aad, sealed.subarray(14));
    expect(opened.equals(payload)).toBe(true);
  });

  it("derives the same password access token and verifier", async () => {
    const kdf: PasswordKdf = { algorithm: "argon2id", ...MIN_COST, salt: randomBytes(16) };
    const password = "mật khẩu thử nghiệm";

    const master = argon2Sync("argon2id", {
      message: Buffer.from(password.normalize("NFKC"), "utf8"),
      nonce: kdf.salt,
      parallelism: kdf.parallelism,
      tagLength: 64,
      memory: kdf.memoryKiB,
      passes: kdf.passes,
    });
    const expectedToken = hkdf(master, NO_SALT, "onesend/v1/password/access");
    const expectedVerifier = createHash("sha256")
      .update("onesend/v1/verifier")
      .update(expectedToken)
      .digest();

    const { accessToken } = await derivePasswordAccess(password, kdf, argon2id);
    expect(Buffer.from(accessToken).equals(expectedToken)).toBe(true);
    expect(Buffer.from(await accessVerifier(accessToken)).equals(expectedVerifier)).toBe(true);
  });

  it("unwraps a link slot from the specification alone", async () => {
    const sessionKeyBytes = generateSessionKeyBytes();
    const { slot, linkSecret } = await createLinkSlot(sessionKeyBytes);

    const expectedToken = hkdf(linkSecret, NO_SALT, "onesend/v1/link/access");
    const { accessToken } = await deriveLinkAccess(linkSecret);
    expect(Buffer.from(accessToken).equals(expectedToken)).toBe(true);

    const kek = hkdf(linkSecret, NO_SALT, "onesend/v1/link/kek");
    const aad = Buffer.concat([
      utf8("onesend/v1/wrap"),
      Uint8Array.of(1 /* version */, 2 /* link */),
    ]);
    expect(slot.wrappedKey[0]).toBe(1);
    const unwrapped = gcmOpen(
      kek,
      slot.wrappedKey.subarray(1, 13),
      aad,
      slot.wrappedKey.subarray(13),
    );
    expect(unwrapped.equals(sessionKeyBytes)).toBe(true);
  });

  it("opens sealed metadata from the specification alone", async () => {
    const sessionKeyBytes = generateSessionKeyBytes();
    const fileId = generateFileId();
    const metaKey = await deriveMetaKey(await importSessionKey(sessionKeyBytes));
    const sealed = await sealFileMeta(metaKey, fileId, {
      name: "ảnh chụp.jpg",
      type: "image/jpeg",
      size: 42,
      modified: null,
      chunkSize: 8 * 1024 * 1024,
    });

    const key = hkdf(sessionKeyBytes, NO_SALT, "onesend/v1/meta-key");
    const aad = Buffer.concat([
      utf8("onesend/v1/meta"),
      Uint8Array.of(1 /* version */, 1 /* file */),
      fileId,
    ]);
    const padded = gcmOpen(key, sealed.subarray(1, 13), aad, sealed.subarray(13));

    expect(padded.length % 256).toBe(0);
    const end = padded.lastIndexOf(0x80);
    expect(padded.subarray(end + 1).every((byte) => byte === 0)).toBe(true);
    expect(JSON.parse(padded.subarray(0, end).toString("utf8"))).toEqual({
      v: 1,
      name: "ảnh chụp.jpg",
      type: "image/jpeg",
      size: 42,
      modified: null,
      chunkSize: 8 * 1024 * 1024,
    });
  });

  it("opens a sealed thumbnail from the specification alone", async () => {
    const sessionKeyBytes = generateSessionKeyBytes();
    const fileId = generateFileId();
    const thumbKey = await deriveThumbKey(await importSessionKey(sessionKeyBytes), fileId);
    const jpeg = Uint8Array.of(0xff, 0xd8, 0xff, ...randomBytes(5000));
    const sealed = await sealThumb(thumbKey, fileId, jpeg);

    const key = hkdf(sessionKeyBytes, fileId, "onesend/v1/thumb-key");
    const aad = Buffer.concat([utf8("onesend/v1/thumb"), Uint8Array.of(1 /* version */), fileId]);
    expect(sealed[0]).toBe(1);
    const padded = gcmOpen(key, sealed.subarray(1, 13), aad, sealed.subarray(13));

    expect(padded.length % 4096).toBe(0);
    const end = padded.lastIndexOf(0x80);
    expect(padded.subarray(end + 1).every((byte) => byte === 0)).toBe(true);
    expect(new Uint8Array(padded.subarray(0, end))).toEqual(jpeg);
  });

  it("opens a sealed note message from the specification alone", async () => {
    const sessionKeyBytes = generateSessionKeyBytes();
    const noteKey = await deriveNoteKey(await importSessionKey(sessionKeyBytes));
    const payload = randomBytes(300);
    const sealed = await sealNote(noteKey, "lan", "state", payload);

    const key = hkdf(sessionKeyBytes, NO_SALT, "onesend/v1/note-key");
    const aad = Buffer.concat([
      utf8("onesend/v1/note"),
      Uint8Array.of(1 /* version */, 2 /* local network */, 2 /* state vector */),
    ]);
    expect(sealed[0]).toBe(1);
    const padded = gcmOpen(key, sealed.subarray(1, 13), aad, sealed.subarray(13));

    expect(padded.length % 256).toBe(0);
    const end = padded.lastIndexOf(0x80);
    expect(padded.subarray(end + 1).every((byte) => byte === 0)).toBe(true);
    expect(new Uint8Array(padded.subarray(0, end))).toEqual(payload);
  });
});
