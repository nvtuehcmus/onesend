import type { Limits } from "@onesend/shared/contract";

import { DAY_MS } from "../shared/util/time";

/**
 * The rules of plan keys as pure functions: no storage, no clock, no network.
 */

export type PassState = "unpaid" | "active" | "expired";

/** Where a key stands at `now`. */
export function passState(
  pass: { state: "unpaid" | "active"; expires_at: number | null },
  now: number,
): PassState {
  if (pass.state === "unpaid" || pass.expires_at === null) return "unpaid";
  if (now < pass.expires_at) return "active";
  return "expired";
}

/**
 * When a new session ends. A session lives for its plan's lifetime, or, when
 * it is created with a key, until the key runs out if that is later. Never
 * longer than the longest a session may live: the blob store's lifecycle rule,
 * the last layer of deletion, is set from that number.
 */
export function sessionExpiry(
  now: number,
  ttlSeconds: number,
  passExpiresAt: number | null,
  maxSessionDays: number,
): number {
  const own = now + ttlSeconds * 1000;
  let wanted = own;
  if (passExpiresAt !== null) wanted = Math.max(own, passExpiresAt);
  return Math.min(wanted, now + maxSessionDays * DAY_MS);
}

/**
 * What a session created with a key may hold: all of the key's space, which
 * the key's own count then shares between its sessions.
 */
export function passLimits(pass: { storage_bytes: number }): Limits {
  return { maxSessionBytes: pass.storage_bytes };
}

/**
 * What of a file never arrived, and so goes back to its key when the file is
 * deleted or its session ends: what was counted for it, less what was stored.
 */
export function unsentBytes(file: { reserved_bytes: number; stored_bytes: number }): number {
  return Math.max(0, file.reserved_bytes - file.stored_bytes);
}

/** A device token as the server issues it: `p1.` and 32 random bytes in base64url. */
export function isWellFormedDeviceToken(token: string): boolean {
  return /^p1\.[A-Za-z0-9_-]{43}$/.test(token);
}
