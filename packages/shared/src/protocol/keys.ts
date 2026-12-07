import type { Bytes } from "./bytes";
import { randomBytes } from "./bytes";
import { FILE_ID_BYTES, Label, SESSION_KEY_BYTES } from "./constants";
import { ProtocolError } from "./errors";
import { deriveAesKey, importKeyMaterial } from "./kdf";

/**
 * The session's root secret, held as a non-extractable WebCrypto key: script on
 * the page can use it but cannot read its bytes, nor the bytes of the keys
 * derived from it, which are themselves non-extractable keys. It can be stored
 * in IndexedDB and passed to Web Workers.
 */
export interface SessionKey {
  readonly base: CryptoKey;
}

/** Fresh session key bytes. Wrap them into a slot, import them, then wipe the array. */
export function generateSessionKeyBytes(): Bytes {
  return randomBytes(SESSION_KEY_BYTES);
}

export async function importSessionKey(raw: Bytes): Promise<SessionKey> {
  if (raw.length !== SESSION_KEY_BYTES) {
    throw new ProtocolError("bad_argument", "session key has the wrong length");
  }
  // deriveKey only: with deriveBits, script could read the raw file, metadata,
  // note and signal keys derived from this one.
  return { base: await importKeyMaterial(raw, ["deriveKey"]) };
}

/** Key for sealed metadata (file names, sizes, types). */
export async function deriveMetaKey(sessionKey: SessionKey): Promise<CryptoKey> {
  return deriveAesKey(sessionKey.base, Label.metaKey);
}

/** Key for the messages two devices exchange through the server to connect on the local network. */
export async function deriveSignalKey(sessionKey: SessionKey): Promise<CryptoKey> {
  return deriveAesKey(sessionKey.base, Label.signalKey);
}

/** Key for the edits of the session's shared notes, on the server and on the local network. */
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

/** Key for the chunks of one file. A key per file bounds how much data any one key protects. */
export async function deriveFileKey(sessionKey: SessionKey, fileId: Bytes): Promise<CryptoKey> {
  checkFileId(fileId);
  return deriveAesKey(sessionKey.base, Label.fileKey, fileId);
}

/** Key for one file's thumbnail. */
export async function deriveThumbKey(sessionKey: SessionKey, fileId: Bytes): Promise<CryptoKey> {
  checkFileId(fileId);
  return deriveAesKey(sessionKey.base, Label.thumbKey, fileId);
}
