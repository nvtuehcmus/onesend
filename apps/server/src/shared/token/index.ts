import type { Bytes } from "@onesend/shared/protocol";
import {
  fromBase64Url,
  randomBytes,
  sha256,
  toBase64Url,
  toHex,
  utf8,
} from "@onesend/shared/protocol";

/**
 * Everything the server signs with SIGNING_KEY. Each kind of token puts its
 * purpose first in the signed message, so one kind can never be replayed as
 * another.
 */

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
  // The length of a MAC is public, so checking it first reveals nothing.
  return given.length === expected.length && crypto.subtle.timingSafeEqual(expected, given);
}

// ── Upload grants ───────────────────────────────────────────────────────────

/**
 * Permission to store the chunks of one file. The Worker checks it without
 * asking the session object, which keeps the upload path short.
 */
export interface GrantClaims {
  code: string;
  uid: string;
  fileId: string;
  /** Number of chunks the file has; a chunk index must be below it. */
  chunks: number;
  /** Largest sealed chunk the file may contain. */
  maxBytes: number;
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
  // The signature is ours, so the payload is the JSON we wrote.
  const claims = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as GrantClaims;
  if (claims.expiresAt > now) return claims;
  return null;
}

// ── Device tickets ──────────────────────────────────────────────────────────

/**
 * A ticket is the credential of one device in one session. The MAC lets the
 * Worker reject forged tickets before it wakes a session object; the session
 * object then looks the ticket up by its hash.
 */
export async function mintTicket(secret: string, code: string): Promise<string> {
  const nonce = toBase64Url(randomBytes(24));
  return `t1.${nonce}.${toBase64Url(await mac(secret, `ticket|${code}|${nonce}`))}`;
}

export async function isTicketFor(secret: string, code: string, ticket: string): Promise<boolean> {
  const [version, nonce, signature, ...rest] = ticket.split(".");
  if (version !== "t1" || !nonce || !signature || rest.length > 0) return false;
  return macMatches(secret, `ticket|${code}|${nonce}`, signature);
}

/** What the session object stores instead of the ticket itself. */
export async function ticketHash(ticket: string): Promise<string> {
  return toHex(await sha256(utf8(ticket)));
}

// ── Bot-check clearance ─────────────────────────────────────────────────────
//
// A clearance names the network it was earned from (the hash `identifyClient`
// computes), so one solved check cannot be handed to scripts elsewhere. A
// device that changes network passes the check again.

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

// ── Decoys and client addresses ─────────────────────────────────────────────

/**
 * A stable salt for a code that has no session, so the answer to "how do I
 * enter this session?" looks the same whether or not the session exists.
 */
export async function decoySalt(secret: string, code: string): Promise<Bytes> {
  return (await mac(secret, `decoy|${code}`)).subarray(0, 16);
}

/**
 * Out of ten codes without a session, how many claim to be open (entered with
 * the code alone) and how many to need a password; the rest claim to need a
 * link. A session is open unless its creator chooses a password or end to
 * end, so most real ones are; the decoys follow, so that no answer singles
 * out a live session. Only entering tells them apart, and failed entries are
 * counted per network.
 */
const DECOY_OPEN_TENTHS = 8;
const DECOY_PASSWORD_TENTHS = 1;

/** The kind of session a code without one claims to be: stable for the code, unpredictable without the key. */
export async function decoyKind(
  secret: string,
  code: string,
): Promise<"open" | "password" | "link"> {
  const draw = (await mac(secret, `decoy|${code}`))[16]! % 10;
  if (draw < DECOY_OPEN_TENTHS) return "open";
  if (draw < DECOY_OPEN_TENTHS + DECOY_PASSWORD_TENTHS) return "password";
  return "link";
}

/** One-way, keyed hash of a client address. The address itself is never stored. */
export async function hashIp(secret: string, ip: string): Promise<string> {
  return toHex((await mac(secret, `ip|${ip}`)).subarray(0, 16));
}
