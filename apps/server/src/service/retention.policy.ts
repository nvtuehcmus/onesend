/**
 * Decisions of the sweeps as pure functions. The sweeps delete data for good,
 * so every rule that makes them hold back lives here, where it is tested.
 */

/** Session ids found in the blob store that no live session claims. */
export function orphansAmong(listed: readonly string[], live: ReadonlySet<string>): string[] {
  return listed.filter((uid) => !live.has(uid));
}

/**
 * The orphan sweep is the one deletion that does not pass through a session
 * object. If a run finds more orphans than expected, something is wrong (a
 * directory outage, a bug), so it deletes nothing and reports instead.
 */
export function isBreakerTripped(orphans: number, limit: number): boolean {
  return orphans > limit;
}

/**
 * Blobs may be deleted as orphans only when every one of them is older than
 * the grace period. A session that is being created, or an upload that is
 * about to be recorded, is never old enough.
 */
export function areAllOlderThan(
  blobs: readonly { uploadedAt: number }[],
  now: number,
  graceSeconds: number,
): boolean {
  const newest = now - graceSeconds * 1000;
  return blobs.every((blob) => blob.uploadedAt <= newest);
}
