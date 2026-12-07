/**
 * A session password never leaves the browser, so only the client can enforce
 * rules about it. The server stores a verifier derived from it; a short
 * password could be guessed offline by whoever holds that verifier.
 */
export const MIN_PASSWORD_LENGTH = 8;

/** Crockford base32: no i, l, o, u, so characters are hard to confuse when read aloud. */
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

const GROUPS = 4;
const GROUP_LENGTH = 4;

/**
 * A random password of 16 characters (80 bits), grouped for reading:
 * `k3m9-x7qp-2w4d-h8zs`.
 */
export function generatePassword(): string {
  const bytes = new Uint8Array(GROUPS * GROUP_LENGTH);
  crypto.getRandomValues(bytes);
  const groups: string[] = [];
  for (let g = 0; g < GROUPS; g++) {
    let group = "";
    for (let i = 0; i < GROUP_LENGTH; i++) {
      // 256 is a multiple of 32, so taking five bits introduces no bias.
      group += ALPHABET[bytes[g * GROUP_LENGTH + i]! & 31]!;
    }
    groups.push(group);
  }
  return groups.join("-");
}

/** True when a password is long enough to be accepted for a new session. */
export function isAcceptablePassword(password: string): boolean {
  return [...password.normalize("NFKC")].length >= MIN_PASSWORD_LENGTH;
}
