import { beforeAll, describe, expect, it } from "vitest";

import { randomBytes, utf8 } from "../bytes";
import {
  MAX_SEALED_NOTE_BYTES,
  NONCE_BYTES,
  NOTE_PAD_BLOCK,
  PROTOCOL_VERSION,
  TAG_BYTES,
} from "../constants";
import { ProtocolError } from "../errors";
import { deriveNoteKey, deriveSignalKey, generateSessionKeyBytes, importSessionKey } from "../keys";
import { openNote, sealNote } from "../note";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof ProtocolError && error.code === code,
  );
}

const OVERHEAD = 1 + NONCE_BYTES + TAG_BYTES;

describe("note messages", () => {
  let noteKey: CryptoKey;

  beforeAll(async () => {
    noteKey = await deriveNoteKey(await importSessionKey(generateSessionKeyBytes()));
  });

  it("round-trip, including an empty payload", async () => {
    for (const payload of [utf8("xin chào 👋"), new Uint8Array(0), randomBytes(5000)]) {
      const sealed = await sealNote(noteKey, "server", "update", payload);
      expect(await openNote(noteKey, "server", "update", sealed)).toEqual(payload);
    }
  });

  it("are padded, so a short edit and a slightly longer one look the same", async () => {
    const one = await sealNote(noteKey, "server", "update", utf8("a"));
    const longer = await sealNote(noteKey, "server", "update", utf8("hunter2 is my password"));
    expect(one.length).toBe(OVERHEAD + NOTE_PAD_BLOCK);
    expect(longer.length).toBe(one.length);
    // A payload of exactly one block needs a second block for the padding byte.
    const full = await sealNote(noteKey, "lan", "state", new Uint8Array(NOTE_PAD_BLOCK));
    expect(full.length).toBe(OVERHEAD + 2 * NOTE_PAD_BLOCK);
  });

  it("cannot move between the two routes, between parts, or to another session", async () => {
    const sealed = await sealNote(noteKey, "server", "update", utf8("ghi chú"));
    await expectCode(openNote(noteKey, "lan", "update", sealed), "authentication_failed");
    await expectCode(openNote(noteKey, "server", "state", sealed), "authentication_failed");

    const other = await deriveNoteKey(await importSessionKey(generateSessionKeyBytes()));
    await expectCode(openNote(other, "server", "update", sealed), "authentication_failed");
  });

  it("use a key of their own", async () => {
    const sessionKey = await importSessionKey(generateSessionKeyBytes());
    const sealed = await sealNote(await deriveNoteKey(sessionKey), "lan", "update", utf8("x"));
    const signalKey = await deriveSignalKey(sessionKey);
    await expectCode(openNote(signalKey, "lan", "update", sealed), "authentication_failed");
  });

  it("detect any change", async () => {
    const sealed = await sealNote(noteKey, "lan", "update", utf8("abc"));
    for (const index of [1, 12, 13, sealed.length - 1]) {
      const changed = sealed.slice();
      changed[index] = changed[index]! ^ 0x01;
      await expectCode(openNote(noteKey, "lan", "update", changed), "authentication_failed");
    }
  });

  it("refuse unknown versions and impossible sizes", async () => {
    const sealed = await sealNote(noteKey, "server", "update", utf8("abc"));
    const future = sealed.slice();
    future[0] = PROTOCOL_VERSION + 1;
    await expectCode(openNote(noteKey, "server", "update", future), "unsupported_version");
    await expectCode(openNote(noteKey, "server", "update", sealed.slice(0, 40)), "bad_format");
    await expectCode(
      openNote(noteKey, "server", "update", new Uint8Array(MAX_SEALED_NOTE_BYTES + 1)),
      "bad_format",
    );
    await expectCode(
      sealNote(noteKey, "server", "update", new Uint8Array(MAX_SEALED_NOTE_BYTES)),
      "bad_argument",
    );
  });
});
