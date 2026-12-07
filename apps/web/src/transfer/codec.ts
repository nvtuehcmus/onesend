import type { Bytes, CodecId } from "@onesend/shared/protocol";
import { Codec } from "@onesend/shared/protocol";

import { TransferError } from "./errors";

/**
 * Lossless compression of chunk payloads, applied before sealing (ciphertext
 * does not compress). Only the platform's own streams are used: no
 * third-party code ever sees plaintext.
 */

const FORMAT: Partial<Record<CodecId, string>> = {
  [Codec.DeflateRaw]: "deflate-raw",
  [Codec.Zstd]: "zstd",
};

export interface CodecSupport {
  canCompress(codec: CodecId): boolean;
  canDecompress(codec: CodecId): boolean;
}

function probe(kind: "compress" | "decompress", codec: CodecId): boolean {
  if (codec === Codec.None) return true;
  const format = FORMAT[codec];
  if (!format) return false;
  try {
    // The constructors throw a TypeError for a format the platform lacks.
    if (kind === "compress") new CompressionStream(format as CompressionFormat);
    else new DecompressionStream(format as CompressionFormat);
    return true;
  } catch {
    return false;
  }
}

function memoized(kind: "compress" | "decompress"): (codec: CodecId) => boolean {
  const known = new Map<CodecId, boolean>();
  return (codec) => {
    let answer = known.get(codec);
    if (answer === undefined) {
      answer = probe(kind, codec);
      known.set(codec, answer);
    }
    return answer;
  };
}

/** What this platform's CompressionStream and DecompressionStream can do. */
export const nativeCodecs: CodecSupport = {
  canCompress: memoized("compress"),
  canDecompress: memoized("decompress"),
};

/**
 * Whether every client that can open a session can also decode zstd. Not yet:
 * browsers without a native zstd decoder would be unable to read such chunks.
 * Until a fallback decoder ships, senders compress with deflate-raw, which
 * every supported browser decodes.
 */
const ZSTD_DECODABLE_EVERYWHERE = false;

/** The codec a sender on this platform uses when it decides to compress. */
export function senderCodec(support: CodecSupport = nativeCodecs): CodecId {
  if (ZSTD_DECODABLE_EVERYWHERE && support.canCompress(Codec.Zstd)) return Codec.Zstd;
  if (support.canCompress(Codec.DeflateRaw)) return Codec.DeflateRaw;
  return Codec.None;
}

async function collect(stream: ReadableStream<Uint8Array>, limit: number): Promise<Bytes> {
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new TransferError("bad_length", "decompressed data is larger than the chunk allows");
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export async function compress(codec: CodecId, data: Bytes): Promise<Bytes> {
  const format = FORMAT[codec];
  if (!format) throw new TransferError("codec_unsupported", "this codec does not compress");
  const stream = new Blob([data])
    .stream()
    .pipeThrough(new CompressionStream(format as CompressionFormat));
  return collect(stream, Number.POSITIVE_INFINITY);
}

/**
 * How much compressed input the decoder is given at a time. A browser's
 * decoder expands each piece it is given in full before anything reads the
 * output, and DEFLATE expands at most about 1032 times, so a crafted chunk
 * costs at most about 16 MiB beyond its expected length before it is refused.
 */
const INPUT_SLICE = 16 * 1024;

async function inflate(format: CompressionFormat, data: Bytes, limit: number): Promise<Bytes> {
  const decoder = new DecompressionStream(format);
  const writer = decoder.writable.getWriter();
  const reader = decoder.readable.getReader();
  const feeding = (async () => {
    for (let offset = 0; offset < data.length; offset += INPUT_SLICE) {
      await writer.ready;
      await writer.write(data.subarray(offset, offset + INPUT_SLICE));
    }
    await writer.close();
  })();
  // A failure while feeding also errors the output, where it is reported.
  feeding.catch(() => undefined);

  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > limit) {
        throw new TransferError("bad_length", "decompressed data is larger than the chunk allows");
      }
      parts.push(value);
    }
    await feeding;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/**
 * Reverses `compress`. The output must be exactly `expectedLength` bytes: the
 * read stops as soon as it would exceed that, and input is fed in small
 * slices, so a crafted chunk cannot expand without bound.
 *
 * zstd is refused for now, though the protocol defines it: no sender uses it
 * yet, and one small piece of zstd input can expand far more than DEFLATE,
 * which slicing does not bound well. It is accepted again with a decoder that
 * writes into a buffer of fixed size.
 */
export async function decompress(
  codec: CodecId,
  data: Bytes,
  expectedLength: number,
  support: CodecSupport = nativeCodecs,
): Promise<Bytes> {
  if (codec === Codec.None) {
    if (data.length !== expectedLength) {
      throw new TransferError("bad_length", "chunk does not have the expected length");
    }
    return data;
  }
  const format = FORMAT[codec];
  if (codec !== Codec.DeflateRaw || !format || !support.canDecompress(codec)) {
    throw new TransferError("codec_unsupported", "this browser cannot decode the chunk's codec");
  }
  let out: Bytes;
  try {
    out = await inflate(format as CompressionFormat, data, expectedLength);
  } catch (error) {
    if (error instanceof TransferError) throw error;
    throw new TransferError("bad_response", "the chunk could not be decompressed");
  }
  if (out.length !== expectedLength) {
    throw new TransferError("bad_length", "chunk does not have the expected length");
  }
  return out;
}
