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

export type SlotKind = "password" | "link" | "open";

export interface PasswordSlot {
  kind: "password";
  kdf: PasswordKdf;
  verifier: Bytes;
  wrappedKey: Bytes;
}

export interface LinkSlot {
  kind: "link";
  verifier: Bytes;
  wrappedKey: Bytes;
}

export interface OpenSlot {
  kind: "open";
  secret: Bytes;
  wrappedKey: Bytes;
}

export type KeySlot = PasswordSlot | LinkSlot | OpenSlot;

const KIND_BYTE: Record<SlotKind, number> = { password: 1, link: 2, open: 3 };

export const WRAPPED_KEY_BYTES = 1 + NONCE_BYTES + SESSION_KEY_BYTES + TAG_BYTES;

function wrapAad(kind: SlotKind): Bytes {
  return concat(utf8(Label.wrap), Uint8Array.of(PROTOCOL_VERSION, KIND_BYTE[kind]));
}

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

export async function createOpenSlot(sessionKeyBytes: Bytes): Promise<OpenSlot> {
  const secret = randomBytes(OPEN_SECRET_BYTES);
  const kek = await deriveOpenKek(secret);
  return { kind: "open", secret, wrappedKey: await wrapSessionKey(kek, sessionKeyBytes, "open") };
}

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
