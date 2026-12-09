import type { Bytes } from "./bytes";
import { fromBase64Url, toBase64Url } from "./bytes";
import { LINK_SECRET_BYTES } from "./constants";

const CODE_MIN = 10_000_000;
const CODE_SPAN = 90_000_000;

export function randomSessionCode(): string {
  const limit = Math.floor(0x1_0000_0000 / CODE_SPAN) * CODE_SPAN;
  const buffer = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buffer);
    const value = buffer[0]!;
    if (value < limit) return String(CODE_MIN + (value % CODE_SPAN));
  }
}

export function normalizeSessionCode(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  if (/^[1-9][0-9]{7}$/.test(digits)) return digits;
  return null;
}

export function formatSessionCode(code: string): string {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}

export function sessionPath(code: string): string {
  return `/s/${code}`;
}

export function buildShareLink(origin: string, code: string, linkSecret?: Bytes): string {
  const base = `${origin}${sessionPath(code)}`;
  if (linkSecret) return `${base}#k=${toBase64Url(linkSecret)}`;
  return base;
}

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
