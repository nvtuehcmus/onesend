/**
 * Known-answer vectors for protocol version 1, frozen in `vectors/v1.json`.
 *
 * Every input is fixed (including nonces, through the test-only entry point),
 * so the outputs never change. A change to this file's snapshot means the wire
 * format changed, which is only allowed together with a new protocol version.
 * Other implementations can check themselves against the same file.
 */
import { describe, expect, it } from "vitest";

import type { Bytes } from "../bytes";
import { toHex, utf8 } from "../bytes";
import { Codec } from "../constants";
import type { PasswordKdf } from "../kdf";
import { accessVerifier, deriveLinkAccess, deriveOpenKek, derivePasswordAccess } from "../kdf";
import {
  deriveFileKey,
  deriveMetaKey,
  deriveNoteKey,
  deriveThumbKey,
  importSessionKey,
} from "../keys";
import {
  sealChunkWithNonce,
  sealMetaWithNonce,
  sealNoteWithNonce,
  sealThumbWithNonce,
  wrapSessionKeyWithNonce,
} from "../testing";
import { argon2id, MIN_COST } from "./argon2";

/** `count` bytes counting up from `start`. */
function sequence(start: number, count: number): Bytes {
  return Uint8Array.from({ length: count }, (_, i) => (start + i) & 0xff);
}

describe("protocol version 1 vectors", () => {
  it("match the frozen file", async () => {
    const sessionKeyBytes = sequence(0x00, 32);
    const fileId = sequence(0xa0, 16);
    const nonce = sequence(0x10, 12);
    const sessionKey = await importSessionKey(sessionKeyBytes);

    const fileKey = await deriveFileKey(sessionKey, fileId);
    const firstPayload = utf8("onesend test vector");
    const lastPayload = sequence(0x00, 64);
    const firstChunk = await sealChunkWithNonce(
      fileKey,
      { fileId, index: 0, final: false },
      Codec.None,
      firstPayload,
      nonce,
    );
    const lastChunk = await sealChunkWithNonce(
      fileKey,
      { fileId, index: 1, final: true },
      Codec.Zstd,
      lastPayload,
      sequence(0x20, 12),
    );

    const fileMeta = {
      v: 1,
      name: "báo cáo.pdf",
      type: "application/pdf",
      size: 123_456,
      modified: 1_764_547_200_000,
      chunkSize: 8 * 1024 * 1024,
    };
    const sealedMeta = await sealMetaWithNonce(
      await deriveMetaKey(sessionKey),
      "file",
      fileId,
      fileMeta,
      sequence(0x30, 12),
    );

    // Sealing looks at a JPEG's first bytes only.
    const thumb = Uint8Array.of(0xff, 0xd8, 0xff, ...sequence(0x00, 29));
    const sealedThumb = await sealThumbWithNonce(
      await deriveThumbKey(sessionKey, fileId),
      fileId,
      thumb,
      sequence(0xb0, 12),
    );

    // Any bytes will do as a payload: sealing does not look inside a note update.
    const notePayload = utf8("ghi chú chung");
    const sealedNote = await sealNoteWithNonce(
      await deriveNoteKey(sessionKey),
      "server",
      "update",
      notePayload,
      sequence(0x50, 12),
    );

    const linkSecret = sequence(0x40, 32);
    const link = await deriveLinkAccess(linkSecret);
    const linkWrapped = await wrapSessionKeyWithNonce(
      link.kek,
      sessionKeyBytes,
      "link",
      sequence(0x60, 12),
    );

    const password = "mật khẩu thử 123";
    const kdf: PasswordKdf = { algorithm: "argon2id", ...MIN_COST, salt: sequence(0x01, 16) };
    const pass = await derivePasswordAccess(password, kdf, argon2id);
    const passwordWrapped = await wrapSessionKeyWithNonce(
      pass.kek,
      sessionKeyBytes,
      "password",
      sequence(0x70, 12),
    );

    // An open slot's secret is kept by the server and handed over on entry.
    const openSecret = sequence(0x80, 32);
    const openWrapped = await wrapSessionKeyWithNonce(
      await deriveOpenKek(openSecret),
      sessionKeyBytes,
      "open",
      sequence(0x90, 12),
    );

    const vectors = {
      protocol: 1,
      sessionKey: toHex(sessionKeyBytes),
      file: {
        fileId: toHex(fileId),
        chunks: [
          {
            index: 0,
            final: false,
            codec: Codec.None,
            nonce: toHex(nonce),
            payload: toHex(firstPayload),
            sealed: toHex(firstChunk),
          },
          {
            index: 1,
            final: true,
            codec: Codec.Zstd,
            nonce: toHex(sequence(0x20, 12)),
            payload: toHex(lastPayload),
            sealed: toHex(lastChunk),
          },
        ],
        meta: {
          nonce: toHex(sequence(0x30, 12)),
          value: fileMeta,
          sealed: toHex(sealedMeta),
        },
        thumb: {
          nonce: toHex(sequence(0xb0, 12)),
          jpeg: toHex(thumb),
          sealed: toHex(sealedThumb),
        },
      },
      note: {
        route: "server",
        part: "update",
        nonce: toHex(sequence(0x50, 12)),
        payload: toHex(notePayload),
        sealed: toHex(sealedNote),
      },
      linkSlot: {
        linkSecret: toHex(linkSecret),
        accessToken: toHex(link.accessToken),
        verifier: toHex(await accessVerifier(link.accessToken)),
        wrapNonce: toHex(sequence(0x60, 12)),
        wrappedKey: toHex(linkWrapped),
      },
      passwordSlot: {
        password,
        kdf: {
          algorithm: kdf.algorithm,
          memoryKiB: kdf.memoryKiB,
          passes: kdf.passes,
          parallelism: kdf.parallelism,
          salt: toHex(kdf.salt),
        },
        accessToken: toHex(pass.accessToken),
        verifier: toHex(await accessVerifier(pass.accessToken)),
        wrapNonce: toHex(sequence(0x70, 12)),
        wrappedKey: toHex(passwordWrapped),
      },
      openSlot: {
        secret: toHex(openSecret),
        wrapNonce: toHex(sequence(0x90, 12)),
        wrappedKey: toHex(openWrapped),
      },
    };

    await expect(`${JSON.stringify(vectors, null, 2)}\n`).toMatchFileSnapshot("../vectors/v1.json");
  });
});
