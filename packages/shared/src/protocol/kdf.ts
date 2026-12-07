import type { Bytes } from "./bytes";
import { concat, sha256, utf8 } from "./bytes";
import { ACCESS_TOKEN_BYTES, Label, LINK_SECRET_BYTES, OPEN_SECRET_BYTES } from "./constants";
import { ProtocolError } from "./errors";

const NO_SALT: Bytes = new Uint8Array(0);

/** Bytes Argon2id must return: the input keying material for the slot keys. */
const PASSWORD_MASTER_BYTES = 64;

/**
 * Imports secret bytes as HKDF input. The returned key cannot be exported again.
 *
 * `deriveBits` returns derived bytes to script, so a key that may only yield
 * other non-extractable keys (the stored session key) is imported without it.
 */
export async function importKeyMaterial(
  material: Bytes,
  // Spelled out rather than the DOM's KeyUsage type: the Worker build has no DOM types.
  usages: ("deriveKey" | "deriveBits")[] = ["deriveKey", "deriveBits"],
): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", material, "HKDF", false, usages);
}

/** HKDF-SHA-256 to a non-extractable AES-256-GCM key. */
export async function deriveAesKey(
  base: CryptoKey,
  info: string,
  salt: Bytes = NO_SALT,
): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: utf8(info) },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** HKDF-SHA-256 to raw bytes. */
export async function deriveBytes(
  base: CryptoKey,
  info: string,
  length: number,
  salt: Bytes = NO_SALT,
): Promise<Bytes> {
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info: utf8(info) },
    base,
    length * 8,
  );
  return new Uint8Array(bits);
}

export interface Argon2idCost {
  /** Memory in kibibytes. */
  memoryKiB: number;
  /** Number of passes over the memory. */
  passes: number;
  /** Number of lanes. Version 1 fixes this at 1. */
  parallelism: number;
}

/** Parameters a client needs to turn a password into slot keys. Stored and served by the server. */
export interface PasswordKdf extends Argon2idCost {
  algorithm: "argon2id";
  salt: Bytes;
}

/**
 * Argon2id (RFC 9106, version 0x13) supplied by the caller, so this package
 * stays free of WebAssembly and of third-party code.
 */
export type Argon2id = (input: {
  password: Bytes;
  salt: Bytes;
  memoryKiB: number;
  passes: number;
  parallelism: number;
  outputBytes: number;
}) => Promise<Bytes>;

export const DEFAULT_ARGON2ID_COST: Argon2idCost = {
  memoryKiB: 64 * 1024,
  passes: 3,
  parallelism: 1,
};

/**
 * What a client accepts. The parameters come from the server, which must not be
 * able to weaken them (a cheap derivation makes the access token it receives
 * easy to brute-force) nor inflate them (to exhaust the device).
 */
export const ARGON2ID_BOUNDS = {
  minMemoryKiB: 19 * 1024,
  maxMemoryKiB: 1024 * 1024,
  minPasses: 2,
  maxPasses: 16,
  parallelism: 1,
  minSaltBytes: 16,
  maxSaltBytes: 64,
} as const;

export function assertAcceptableKdf(kdf: PasswordKdf): void {
  const b = ARGON2ID_BOUNDS;
  const reject = (what: string): never => {
    throw new ProtocolError("kdf_rejected", `key-derivation parameters rejected: ${what}`);
  };
  if (kdf.algorithm !== "argon2id") reject("unknown algorithm");
  if (!Number.isInteger(kdf.memoryKiB) || kdf.memoryKiB < b.minMemoryKiB) reject("memory too low");
  if (kdf.memoryKiB > b.maxMemoryKiB) reject("memory too high");
  if (!Number.isInteger(kdf.passes) || kdf.passes < b.minPasses) reject("too few passes");
  if (kdf.passes > b.maxPasses) reject("too many passes");
  if (kdf.parallelism !== b.parallelism) reject("parallelism must be 1");
  if (kdf.salt.length < b.minSaltBytes || kdf.salt.length > b.maxSaltBytes) reject("salt length");
}

/** The two things a slot secret yields: a key that unwraps the session key, and proof of access. */
export interface AccessKeys {
  /** Stays in the browser. Unwraps the session key. */
  kek: CryptoKey;
  /** Sent to the server, which stores only `accessVerifier(accessToken)`. */
  accessToken: Bytes;
}

/**
 * Derives slot keys from a password. The password is normalised to NFKC first,
 * so the same characters typed on different keyboards or input methods (composed
 * or decomposed Vietnamese diacritics, for example) give the same keys.
 */
export async function derivePasswordAccess(
  password: string,
  kdf: PasswordKdf,
  argon2id: Argon2id,
): Promise<AccessKeys> {
  assertAcceptableKdf(kdf);
  const master = await argon2id({
    password: utf8(password.normalize("NFKC")),
    salt: kdf.salt,
    memoryKiB: kdf.memoryKiB,
    passes: kdf.passes,
    parallelism: kdf.parallelism,
    outputBytes: PASSWORD_MASTER_BYTES,
  });
  if (master.length !== PASSWORD_MASTER_BYTES) {
    throw new ProtocolError("bad_argument", "Argon2id returned the wrong number of bytes");
  }
  try {
    const base = await importKeyMaterial(master);
    return {
      kek: await deriveAesKey(base, Label.passwordKek),
      accessToken: await deriveBytes(base, Label.passwordAccess, ACCESS_TOKEN_BYTES),
    };
  } finally {
    master.fill(0);
  }
}

/** Derives slot keys from the secret carried in a share link. */
export async function deriveLinkAccess(linkSecret: Bytes): Promise<AccessKeys> {
  if (linkSecret.length !== LINK_SECRET_BYTES) {
    throw new ProtocolError("bad_argument", "link secret has the wrong length");
  }
  const base = await importKeyMaterial(linkSecret);
  return {
    kek: await deriveAesKey(base, Label.linkKek),
    accessToken: await deriveBytes(base, Label.linkAccess, ACCESS_TOKEN_BYTES),
  };
}

/**
 * Derives the key that unwraps an open slot's session key. There is no access
 * token: the server lets in whoever names the session code, and hands over the
 * secret together with the wrapped key.
 */
export async function deriveOpenKek(openSecret: Bytes): Promise<CryptoKey> {
  if (openSecret.length !== OPEN_SECRET_BYTES) {
    throw new ProtocolError("bad_argument", "open secret has the wrong length");
  }
  return deriveAesKey(await importKeyMaterial(openSecret), Label.openKek);
}

/** What the server stores and compares against. Runs on both sides. */
export async function accessVerifier(accessToken: Bytes): Promise<Bytes> {
  if (accessToken.length !== ACCESS_TOKEN_BYTES) {
    throw new ProtocolError("bad_argument", "access token has the wrong length");
  }
  return sha256(concat(utf8(Label.verifier), accessToken));
}
