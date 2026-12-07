import {
  CHUNK_OVERHEAD_BYTES,
  MAX_CHUNK_SIZE,
  MAX_CHUNKS_PER_FILE,
  MIN_CHUNK_SIZE,
} from "./constants";
import { ProtocolError } from "./errors";

/** A chunk size is a power of two between the protocol's minimum and maximum. */
export function isValidChunkSize(value: number): boolean {
  return (
    Number.isInteger(value) &&
    value >= MIN_CHUNK_SIZE &&
    value <= MAX_CHUNK_SIZE &&
    (value & (value - 1)) === 0
  );
}

function assertFileShape(size: number, chunkSize: number): void {
  if (!Number.isSafeInteger(size) || size < 0) {
    throw new ProtocolError("bad_argument", "file size is not a non-negative integer");
  }
  if (!isValidChunkSize(chunkSize)) {
    throw new ProtocolError("bad_argument", "chunk size is not allowed");
  }
}

/**
 * Number of chunks of a file. An empty file still has one (empty, final) chunk,
 * so every file ends in an authenticated final chunk.
 */
export function chunkCount(size: number, chunkSize: number): number {
  assertFileShape(size, chunkSize);
  let count = Math.ceil(size / chunkSize);
  if (size === 0) count = 1;
  if (count > MAX_CHUNKS_PER_FILE) {
    throw new ProtocolError("bad_argument", "file has too many chunks for this chunk size");
  }
  return count;
}

/** Plaintext byte range `[start, end)` of chunk `index`, and whether it is the last one. */
export function chunkRange(
  index: number,
  size: number,
  chunkSize: number,
): { start: number; end: number; final: boolean } {
  const count = chunkCount(size, chunkSize);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new ProtocolError("bad_argument", "chunk index is out of range");
  }
  const start = index * chunkSize;
  return { start, end: Math.min(size, start + chunkSize), final: index === count - 1 };
}

/** Largest sealed chunk a file with this chunk size can produce. */
export function sealedChunkLimit(chunkSize: number): number {
  return chunkSize + CHUNK_OVERHEAD_BYTES;
}
