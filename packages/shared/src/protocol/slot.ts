import type { Bytes } from "./bytes";
import { concat, randomBytes, utf8 } from "./bytes";
import {
  Label,
  LINK_SECRET_BYTES,
  NONCE_BYTES,
  OPEN_SECRET_BYTES,
  PROTOCOL_VERSION,
  SESSION_KEY_BYTES,
  TAG_BYTES,
} from "./constants";
import { ProtocolError } from "./errors";
import type { Argon2id, Argon2idCost, PasswordKdf } from "./kdf";
import {
  accessVerifier,
  ARGON2ID_BOUNDS,
  DEFAULT_ARGON2ID_COST,
  deriveLinkAccess,
  deriveOpenKek,
  derivePasswordAccess,
} from "./kdf";

/**
 * A key slot is one way into a session: the session key wrapped under a key
 * derived from the slot secret.
 *
 * - `password`: the secret is a password the user types after the session code.
 *   The server never sees it: end-to-end encrypted.
 * - `open`: the session code alone lets a device in. The server keeps the
 *   secret and hands it over on entry, so the session is encrypted in the
 *   browser but the server can open it.
 * - `link`: the secret travels after `#` in a share link or QR code, a part
 *   of the address browsers never send. The server never sees it: end-to-end
 *   encrypted, with nothing to type. The page calls it End to end.
 */
export type SlotKind = "password" | "link" | "open";

/** `verifier` is `accessVerifier(accessToken)`; the server compares a visitor's token against it. */
export interface PasswordSlot {
  kind: "password";
  /** Public: served to anyone who asks for the session. */
  kdf: PasswordKdf;
  verifier: Bytes;
  /** The session key sealed under the slot's key-encryption key. Served after access is proven. */
  wrappedKey: Bytes;
}

export interface LinkSlot {
  kind: "link";
  verifier: Bytes;
  wrappedKey: Bytes;
}

export interface OpenSlot {
  kind: "open";
  /** Kept by the server, apart from the wrapped key, and handed to every device that enters. */
  secret: Bytes;
  wrappedKey: Bytes;
}

export type KeySlot = PasswordSlot | LinkSlot | OpenSlot;

const KIND_BYTE: Record<SlotKind, number> = { password: 1, link: 2, open: 3 };

/** Length of a wrapped session key: version, nonce, ciphertext, tag. */
export const WRAPPED_KEY_BYTES = 1 + NONCE_BYTES + SESSION_KEY_BYTES + TAG_BYTES;

function wrapAad(kind: SlotKind): Bytes {
  return concat(utf8(Label.wrap), Uint8Array.of(PROTOCOL_VERSION, KIND_BYTE[kind]));
}

/** Seals the session key under a slot key with a caller-chosen nonce. Tests only. */
export async function wrapSessionKeyWithNonce(
  kek: CryptoKey,
  sessionKeyBytes: Bytes,
  kind: SlotKind,
  nonce: Bytes,
): Promise<Bytes> {
  if (sessionKeyBytes.length !== SESSION_KEY_BYTES || nonce.length !== NONCE_BYTES) {
    throw new ProtocolError("bad_argument", "session key or nonce has the wrong length");
  }
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: wrapAad(kind), tagLength: TAG_BYTES * 8 },
    kek,
    sessionKeyBytes,
  );
  return concat(Uint8Array.of(PROTOCOL_VERSION), nonce, new Uint8Array(sealed));
}

export async function wrapSessionKey(
  kek: CryptoKey,
  sessionKeyBytes: Bytes,
  kind: SlotKind,
): Promise<Bytes> {
  return wrapSessionKeyWithNonce(kek, sessionKeyBytes, kind, randomBytes(NONCE_BYTES));
}

/** Returns the raw session key. Import it with `importSessionKey`, then wipe the array. */
export async function unwrapSessionKey(
  kek: CryptoKey,
  wrappedKey: Bytes,
  kind: SlotKind,
): Promise<Bytes> {
  if (wrappedKey.length !== WRAPPED_KEY_BYTES) {
    throw new ProtocolError("bad_format", "wrapped key has the wrong length");
  }
  if (wrappedKey[0] !== PROTOCOL_VERSION) {
    throw new ProtocolError("unsupported_version", "unknown wrapped-key version");
  }
  try {
    const raw = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: wrappedKey.subarray(1, 1 + NONCE_BYTES),
        additionalData: wrapAad(kind),
        tagLength: TAG_BYTES * 8,
      },
      kek,
      wrappedKey.subarray(1 + NONCE_BYTES),
    );
    return new Uint8Array(raw);
  } catch {
    throw new ProtocolError("authentication_failed", "the session key could not be unwrapped");
  }
}

/** Builds the slot for a session protected by a password. */
export async function createPasswordSlot(
  password: string,
  sessionKeyBytes: Bytes,
  argon2id: Argon2id,
  cost: Argon2idCost = DEFAULT_ARGON2ID_COST,
): Promise<PasswordSlot> {
  const kdf: PasswordKdf = {
    algorithm: "argon2id",
    ...cost,
    salt: randomBytes(ARGON2ID_BOUNDS.minSaltBytes),
  };
  const { kek, accessToken } = await derivePasswordAccess(password, kdf, argon2id);
  return {
    kind: "password",
    kdf,
    verifier: await accessVerifier(accessToken),
    wrappedKey: await wrapSessionKey(kek, sessionKeyBytes, "password"),
  };
}

/**
 * Builds the slot for a session without a password, which its code alone opens.
 * The secret goes to the server with the slot: the files are still sealed in the
 * browser, so the blob store never holds anything readable, but the server can
 * open the session. A password slot is the end-to-end choice.
 */
export async function createOpenSlot(sessionKeyBytes: Bytes): Promise<OpenSlot> {
  const secret = randomBytes(OPEN_SECRET_BYTES);
  const kek = await deriveOpenKek(secret);
  return { kind: "open", secret, wrappedKey: await wrapSessionKey(kek, sessionKeyBytes, "open") };
}

/** Builds the slot of an end-to-end session, opened by its share link, and the secret to put after `#`. */
export async function createLinkSlot(
  sessionKeyBytes: Bytes,
): Promise<{ slot: LinkSlot; linkSecret: Bytes }> {
  const linkSecret = randomBytes(LINK_SECRET_BYTES);
  const { kek, accessToken } = await deriveLinkAccess(linkSecret);
  return {
    linkSecret,
    slot: {
      kind: "link",
      verifier: await accessVerifier(accessToken),
      wrappedKey: await wrapSessionKey(kek, sessionKeyBytes, "link"),
    },
  };
}
