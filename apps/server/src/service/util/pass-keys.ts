import { PASS_KEY_ALPHABET, PASS_KEY_LENGTH } from "@onesend/shared/contract";
import { randomBytes, sha256, toBase64Url, toHex, utf8 } from "@onesend/shared/protocol";

/**
 * The random secrets of plan keys, and what the database keeps instead of
 * them. Keys and device tokens are bearer secrets with 100 and 256 random
 * bits; a plain hash is enough to keep a copy of the database from being
 * usable, and it lets a request be matched with one indexed lookup.
 */

/** Characters drawn uniformly from the 32-letter alphabet: 256 is a multiple of 32. */
function randomCharacters(count: number): string {
  let out = "";
  for (const byte of randomBytes(count)) out += PASS_KEY_ALPHABET[byte & 31];
  return out;
}

/** A new key, in its normalised form (20 characters, no dashes). */
export function newPassKey(): string {
  return randomCharacters(PASS_KEY_LENGTH);
}

export async function passKeyHash(normalizedKey: string): Promise<string> {
  return toHex(await sha256(utf8(`onesend/pass-key|${normalizedKey}`)));
}

/** The credential of one device for one key. */
export function newDeviceToken(): string {
  return `p1.${toBase64Url(randomBytes(32))}`;
}

export async function deviceTokenHash(token: string): Promise<string> {
  return toHex(await sha256(utf8(`onesend/pass-device|${token}`)));
}

/**
 * A short order reference: "OS" and 8 characters. It is what a person reads
 * out, and what a bank transfer carries as its content (see
 * `referencesIn`), so it uses only digits and capital letters.
 */
export function newOrderReference(): string {
  return `OS${randomCharacters(8)}`;
}
