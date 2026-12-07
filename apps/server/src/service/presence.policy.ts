import { MINUTE_MS } from "../shared/util/time";

/**
 * Rules of the visit counter (PresenceObject). One object counts for the whole
 * site: the numbers are small, and one place keeps them exact.
 */
export const PRESENCE_NAME = "onesend";

/**
 * Carries the keyed hash of the caller's network from the API to the object.
 * The API sets it on every stream it hands over, replacing anything the caller
 * sent; the object is reached only through the API.
 */
export const NETWORK_HEADER = "x-onesend-network";

/**
 * Counter streams one network may hold open at once. A home or an office has a
 * few pages open; a script opening thousands would inflate "online" and fill
 * the object's memory.
 */
export const MAX_STREAMS_PER_NETWORK = 20;

/**
 * How long a change waits before every page hears of it. A burst of arrivals
 * or departures then costs each page one message, not one per change.
 */
export const BROADCAST_DELAY_MS = 5_000;

/** The day's totals are copied to the database at most this often. */
export const FLUSH_INTERVAL_MS = MINUTE_MS;

/** What the object has still to do, in milliseconds since 1970-01-01 UTC. Null: nothing. */
export interface PresenceDue {
  /** When every page should hear the current numbers. */
  broadcastAt: number | null;
  /** The first change to the totals not yet copied to the database. */
  dirtySince: number | null;
  /** When the totals were last copied. */
  flushedAt: number;
}

/** When the totals may be copied next: one interval after the last copy, and not before there is a change. */
export function flushAt(due: PresenceDue): number | null {
  if (due.dirtySince === null) return null;
  return Math.max(due.dirtySince, due.flushedAt + FLUSH_INTERVAL_MS);
}

/** When the object's alarm should next fire, or null if it has nothing to do. */
export function nextWake(due: PresenceDue): number | null {
  const flush = flushAt(due);
  if (due.broadcastAt === null) return flush;
  if (flush === null) return due.broadcastAt;
  return Math.min(due.broadcastAt, flush);
}
