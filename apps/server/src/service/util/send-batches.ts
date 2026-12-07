/** A queue send takes at most 100 messages. */
const SEND_MESSAGES = 100;

/** And at most 256 KB in all; stay well below it. */
const SEND_BYTES = 200_000;

/**
 * Splits messages into sends that each stay within a queue send's limits.
 * `sizeOf` is a message's size in bytes; one larger than a whole send still
 * gets a send of its own, and the queue refuses it there.
 */
export function inSends<T>(items: readonly T[], sizeOf: (item: T) => number): T[][] {
  const sends: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = sizeOf(item);
    const full = current.length >= SEND_MESSAGES || bytes + size > SEND_BYTES;
    if (current.length > 0 && full) {
      sends.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length > 0) sends.push(current);
  return sends;
}
