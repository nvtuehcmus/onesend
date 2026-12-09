import type { Bytes, CodecId } from "@onesend/server/protocol";
import { Codec, join } from "@onesend/server/protocol";

import { TransferError } from "../transfer.errors";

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

export const nativeCodecs: CodecSupport = {
  canCompress: memoized("compress"),
  canDecompress: memoized("decompress"),
};

const ZSTD_DECODABLE_EVERYWHERE = false;

export function senderCodec(support: CodecSupport = nativeCodecs): CodecId {
  if (ZSTD_DECODABLE_EVERYWHERE && support.canCompress(Codec.Zstd)) return Codec.Zstd;
  if (support.canCompress(Codec.DeflateRaw)) return Codec.DeflateRaw;
  return Codec.None;
}

export async function compress(codec: CodecId, data: Bytes): Promise<Bytes> {
  const format = FORMAT[codec];
  if (!format) throw new TransferError("codec_unsupported", "this codec does not compress");
  const stream = new Blob([data])
    .stream()
    .pipeThrough(new CompressionStream(format as CompressionFormat));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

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
  return join(parts);
}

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
