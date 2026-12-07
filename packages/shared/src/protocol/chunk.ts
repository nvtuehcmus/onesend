import type { Bytes } from "./bytes";
import { concat, randomBytes, u32be, utf8 } from "./bytes";
import type { CodecId } from "./constants";
import {
  CHUNK_HEADER_BYTES,
  CHUNK_OVERHEAD_BYTES,
  Codec,
  FILE_ID_BYTES,
  Label,
  NONCE_BYTES,
  PROTOCOL_VERSION,
  TAG_BYTES,
} from "./constants";
import { ProtocolError } from "./errors";

/** Where a chunk sits. Authenticated with the chunk, so it cannot be moved, swapped or dropped. */
export interface ChunkPosition {
  fileId: Bytes;
  /** Zero-based index inside the file. */
  index: number;
  /** True for the last chunk of the file. */
  final: boolean;
}

export interface OpenedChunk {
  /** How `payload` was transformed before sealing. The caller reverses it. */
  codec: CodecId;
  payload: Bytes;
}

const KNOWN_CODECS: ReadonlySet<number> = new Set(Object.values(Codec));

function assertPosition(position: ChunkPosition): void {
  if (position.fileId.length !== FILE_ID_BYTES) {
    throw new ProtocolError("bad_argument", "file id has the wrong length");
  }
  // u32be() below rejects an index that does not fit.
}

/**
 * Additional authenticated data of a chunk:
 * label ‖ file id ‖ index (u32, big-endian) ‖ final flag ‖ version ‖ codec.
 */
function chunkAad(position: ChunkPosition, codec: number): Bytes {
  let finalFlag = 0;
  if (position.final) finalFlag = 1;
  return concat(
    utf8(Label.chunk),
    position.fileId,
    u32be(position.index),
    Uint8Array.of(finalFlag, PROTOCOL_VERSION, codec),
  );
}

/** Seals a chunk with a caller-chosen nonce. Tests only: production code uses `sealChunk`. */
export async function sealChunkWithNonce(
  fileKey: CryptoKey,
  position: ChunkPosition,
  codec: CodecId,
  payload: Bytes,
  nonce: Bytes,
): Promise<Bytes> {
  assertPosition(position);
  if (!KNOWN_CODECS.has(codec)) throw new ProtocolError("bad_argument", "unknown codec");
  if (nonce.length !== NONCE_BYTES) throw new ProtocolError("bad_argument", "bad nonce length");

  const sealed = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: nonce,
      additionalData: chunkAad(position, codec),
      tagLength: TAG_BYTES * 8,
    },
    fileKey,
    payload,
  );
  const out = new Uint8Array(CHUNK_HEADER_BYTES + sealed.byteLength);
  out[0] = PROTOCOL_VERSION;
  out[1] = codec;
  out.set(nonce, 2);
  out.set(new Uint8Array(sealed), CHUNK_HEADER_BYTES);
  return out;
}

/**
 * Seals one chunk: `version ‖ codec ‖ nonce ‖ AES-256-GCM(payload) ‖ tag`.
 *
 * The nonce is random, so sealing the same position twice (a retry after the
 * file changed on disk, for example) never reuses a nonce under the file key.
 */
export async function sealChunk(
  fileKey: CryptoKey,
  position: ChunkPosition,
  codec: CodecId,
  payload: Bytes,
): Promise<Bytes> {
  return sealChunkWithNonce(fileKey, position, codec, payload, randomBytes(NONCE_BYTES));
}

/**
 * Opens a sealed chunk. Fails with `authentication_failed` when the key is
 * wrong, the bytes were modified, or the chunk is not the one at `position`.
 */
export async function openChunk(
  fileKey: CryptoKey,
  position: ChunkPosition,
  sealed: Bytes,
): Promise<OpenedChunk> {
  assertPosition(position);
  if (sealed.length < CHUNK_OVERHEAD_BYTES) {
    throw new ProtocolError("bad_format", "sealed chunk is too short");
  }
  if (sealed[0] !== PROTOCOL_VERSION) {
    throw new ProtocolError("unsupported_version", "unknown chunk format version");
  }
  const codec = sealed[1]!;
  if (!KNOWN_CODECS.has(codec)) {
    throw new ProtocolError("unsupported_version", "unknown chunk codec");
  }
  try {
    const payload = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: sealed.subarray(2, CHUNK_HEADER_BYTES),
        additionalData: chunkAad(position, codec),
        tagLength: TAG_BYTES * 8,
      },
      fileKey,
      sealed.subarray(CHUNK_HEADER_BYTES),
    );
    return { codec: codec as CodecId, payload: new Uint8Array(payload) };
  } catch {
    throw new ProtocolError("authentication_failed", "chunk failed authentication");
  }
}
