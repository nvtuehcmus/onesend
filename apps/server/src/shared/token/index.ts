import type { Bytes } from "../protocol";
import { fromBase64Url, randomBytes, sha256, toBase64Url, toHex, utf8 } from "../protocol";

async function mac(secret: string, message: string): Promise<Bytes> {
  const key = await crypto.subtle.importKey(
    "raw",
    utf8(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8(message)));
}

async function macMatches(secret: string, message: string, candidate: string): Promise<boolean> {
  let given: Bytes;
  try {
    given = fromBase64Url(candidate);
  } catch {
    return false;
  }
  const expected = await mac(secret, message);
  return given.length === expected.length && crypto.subtle.timingSafeEqual(expected, given);
}

export interface GrantClaims {
  code: string;
  uid: string;
  fileId: string;
  chunks: number;
  maxBytes: number;
  lastBytes?: number;
  expiresAt: number;
}

export async function signGrant(secret: string, claims: GrantClaims): Promise<string> {
  const payload = toBase64Url(utf8(JSON.stringify(claims)));
  return `g1.${payload}.${toBase64Url(await mac(secret, `grant|${payload}`))}`;
}

export async function verifyGrant(
  secret: string,
  grant: string,
  now: number,
): Promise<GrantClaims | null> {
  const [version, payload, signature, ...rest] = grant.split(".");
  if (version !== "g1" || !payload || !signature || rest.length > 0) return null;
  if (!(await macMatches(secret, `grant|${payload}`, signature))) return null;
  const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as GrantClaims;
  if (claims.expiresAt > now) return claims;
  return null;
}

export async function mintTicket(secret: string, code: string): Promise<string> {
  const nonce = toBase64Url(randomBytes(24));
  return `t1.${nonce}.${toBase64Url(await mac(secret, `ticket|${code}|${nonce}`))}`;
}

export async function isTicketFor(secret: string, code: string, ticket: string): Promise<boolean> {
  const [version, nonce, signature, ...rest] = ticket.split(".");
  if (version !== "t1" || !nonce || !signature || rest.length > 0) return false;
  return macMatches(secret, `ticket|${code}|${nonce}`, signature);
}

export async function ticketHash(ticket: string): Promise<string> {
  return toHex(await sha256(utf8(ticket)));
}

export async function signClearance(
  secret: string,
  expiresAt: number,
  ipHash: string,
): Promise<string> {
  const signature = await mac(secret, `clearance|${expiresAt}|${ipHash}`);
  return `c2.${expiresAt}.${toBase64Url(signature)}`;
}

export async function isClearanceValid(
  secret: string,
  value: string,
  now: number,
  ipHash: string,
): Promise<boolean> {
  const [version, expires, signature, ...rest] = value.split(".");
  if (version !== "c2" || !expires || !signature || rest.length > 0) return false;
  if (!/^[0-9]{1,16}$/.test(expires) || Number(expires) <= now) return false;
  return macMatches(secret, `clearance|${expires}|${ipHash}`, signature);
}

export async function decoySalt(secret: string, code: string): Promise<Bytes> {
  return (await mac(secret, `decoy|${code}`)).subarray(0, 16);
}

const DECOY_OPEN_TENTHS = 8;
const DECOY_PASSWORD_TENTHS = 1;

export async function decoyKind(
  secret: string,
  code: string,
): Promise<"open" | "password" | "link"> {
  const draw = (await mac(secret, `decoy|${code}`))[16]! % 10;
  if (draw < DECOY_OPEN_TENTHS) return "open";
  if (draw < DECOY_OPEN_TENTHS + DECOY_PASSWORD_TENTHS) return "password";
  return "link";
}

export async function hashIp(secret: string, ip: string): Promise<string> {
  return toHex((await mac(secret, `ip|${ip}`)).subarray(0, 16));
}
