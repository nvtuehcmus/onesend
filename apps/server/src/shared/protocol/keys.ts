import type { Bytes } from "./bytes";
import { randomBytes } from "./bytes";
import { FILE_ID_BYTES, Label, SESSION_KEY_BYTES } from "./constants";
import { ProtocolError } from "./errors";
import { deriveAesKey, importKeyMaterial } from "./kdf";

export interface SessionKey {
  readonly base: CryptoKey;
}

export function generateSessionKeyBytes(): Bytes {
  return randomBytes(SESSION_KEY_BYTES);
}

export async function importSessionKey(raw: Bytes): Promise<SessionKey> {
  if (raw.length !== SESSION_KEY_BYTES) {
    throw new ProtocolError("bad_argument", "session key has the wrong length");
  }
  return { base: await importKeyMaterial(raw, ["deriveKey"]) };
}

export async function deriveMetaKey(sessionKey: SessionKey): Promise<CryptoKey> {
  return deriveAesKey(sessionKey.base, Label.metaKey);
}

export async function deriveSignalKey(sessionKey: SessionKey): Promise<CryptoKey> {
  return deriveAesKey(sessionKey.base, Label.signalKey);
}

export async function deriveNoteKey(sessionKey: SessionKey): Promise<CryptoKey> {
  return deriveAesKey(sessionKey.base, Label.noteKey);
}

export function generateFileId(): Bytes {
  return randomBytes(FILE_ID_BYTES);
}

function checkFileId(fileId: Bytes): void {
  if (fileId.length !== FILE_ID_BYTES) {
    throw new ProtocolError("bad_argument", "file id has the wrong length");
  }
}

export async function deriveFileKey(sessionKey: SessionKey, fileId: Bytes): Promise<CryptoKey> {
  checkFileId(fileId);
  return deriveAesKey(sessionKey.base, Label.fileKey, fileId);
}

export async function deriveThumbKey(sessionKey: SessionKey, fileId: Bytes): Promise<CryptoKey> {
  checkFileId(fileId);
  return deriveAesKey(sessionKey.base, Label.thumbKey, fileId);
}
