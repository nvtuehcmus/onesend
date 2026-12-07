import type { Bytes } from "./bytes";
import { ProtocolError } from "./errors";

/**
 * ISO/IEC 7816-4 padding: a 0x80 byte, then zeros up to the next multiple of
 * `block`. Sealed records are padded so their size says less about what they hold.
 */
export function pad(data: Uint8Array, block: number): Bytes {
  const padded = new Uint8Array(Math.ceil((data.length + 1) / block) * block);
  padded.set(data);
  padded[data.length] = 0x80;
  return padded;
}

/** Removes the padding `pad` added. `what` names the record in the error. */
export function unpad(padded: Uint8Array, what: string): Uint8Array {
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0) end--;
  if (end < 0 || padded[end] !== 0x80) {
    throw new ProtocolError("bad_format", `${what} padding is malformed`);
  }
  return padded.subarray(0, end);
}
