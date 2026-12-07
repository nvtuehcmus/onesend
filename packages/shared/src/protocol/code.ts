import { fromBase64Url, toBase64Url } from "./bytes";
import type { Bytes } from "./bytes";
import { LINK_SECRET_BYTES } from "./constants";

/**
 * The session code: eight decimal digits a person can read out or type.
 * It identifies a session, and the server knows it. A session without a
 * password is entered with the code alone (an open slot); one with a password
 * needs the password as well, and only then is it out of the server's reach.
 */
export const CODE_DIGITS = 8;

const CODE_MIN = 10_000_000;
const CODE_SPAN = 90_000_000;

/** A uniformly random code. The first digit is never 0, so no code loses a leading zero. */
export function randomSessionCode(): string {
  // Rejection sampling: discard values above the largest multiple of CODE_SPAN.
  const limit = Math.floor(0x1_0000_0000 / CODE_SPAN) * CODE_SPAN;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    const value = buffer[0]!;
    if (value < limit) return String(CODE_MIN + (value % CODE_SPAN));
  }
}

/** Accepts what people type ("1234 5678", "1234-5678"). Returns null when it is not a code. */
export function normalizeSessionCode(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  if (/^[1-9][0-9]{7}$/.test(digits)) return digits;
  return null;
}

export function formatSessionCode(code: string): string {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}

/** Path of a session page. The link secret, when there is one, goes after `#`. */
export function sessionPath(code: string): string {
  return `/s/${code}`;
}

/**
 * Builds a share link. The fragment (everything after `#`) is never sent to the
 * server by browsers, which is why the link secret lives there.
 */
export function buildShareLink(origin: string, code: string, linkSecret?: Bytes): string {
  const base = `${origin}${sessionPath(code)}`;
  if (linkSecret) return `${base}#k=${toBase64Url(linkSecret)}`;
  return base;
}

/** Reads the link secret from a URL fragment such as `#k=…`. Returns null when absent or malformed. */
export function parseLinkSecret(fragment: string): Bytes | null {
  const match = /^#?k=([A-Za-z0-9_-]+)$/.exec(fragment);
  if (!match) return null;
  try {
    const secret = fromBase64Url(match[1]!);
    if (secret.length === LINK_SECRET_BYTES) return secret;
    return null;
  } catch {
    return null;
  }
}
