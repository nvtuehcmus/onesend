import { describe, expect, it } from "vitest";

import { Label } from "../constants";
import { deriveBytes } from "../kdf";
import {
  deriveFileKey,
  deriveMetaKey,
  deriveNoteKey,
  deriveSignalKey,
  generateFileId,
  generateSessionKeyBytes,
  importSessionKey,
} from "../keys";

describe("stored session key", () => {
  it("cannot be read, nor give its derived keys' bytes to script", async () => {
    const sessionKey = await importSessionKey(generateSessionKeyBytes());

    expect(sessionKey.base.extractable).toBe(false);
    expect(sessionKey.base.usages).toEqual(["deriveKey"]);
    await expect(crypto.subtle.exportKey("raw", sessionKey.base)).rejects.toThrow();
    await expect(deriveBytes(sessionKey.base, Label.noteKey, 32)).rejects.toThrow();
  });

  it("still derives every key the protocol needs, none of them extractable", async () => {
    const sessionKey = await importSessionKey(generateSessionKeyBytes());
    const derived = await Promise.all([
      deriveMetaKey(sessionKey),
      deriveNoteKey(sessionKey),
      deriveSignalKey(sessionKey),
      deriveFileKey(sessionKey, generateFileId()),
    ]);
    for (const key of derived) {
      expect(key.extractable).toBe(false);
      await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
    }
  });
});
