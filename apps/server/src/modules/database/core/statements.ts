export const MAX_BOUND_VALUES = 100;

export function placeholders(count: number): string {
  if (count < 1) throw new RangeError("an IN list needs at least one value");
  return Array.from({ length: count }, () => "?").join(", ");
}

export function inBatches<T>(values: readonly T[], reserved = 0): T[][] {
  const size = MAX_BOUND_VALUES - reserved;
  if (size < 1) throw new RangeError("no room left for the list");
  const out: T[][] = [];
  for (let start = 0; start < values.length; start += size) {
    out.push(values.slice(start, start + size));
  }
  return out;
}

export function blobBytes(value: unknown): Uint8Array<ArrayBuffer> {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  return new Uint8Array(0);
}
