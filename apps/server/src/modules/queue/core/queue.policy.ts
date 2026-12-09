import type { QueueLimits } from "../queue.types";

export function inSends<T>(
  items: readonly T[],
  sizeOf: (item: T) => number,
  limits: QueueLimits,
): T[][] {
  const sends: T[][] = [];
  let current: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = sizeOf(item);
    const full = current.length >= limits.messages || bytes + size > limits.bytes;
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
