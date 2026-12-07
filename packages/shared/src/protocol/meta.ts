import type { Bytes } from "./bytes";
import { concat, fromUtf8, randomBytes, utf8 } from "./bytes";
import {
  FILE_ID_BYTES,
  Label,
  MAX_SEALED_META_BYTES,
  META_PAD_BLOCK,
  NONCE_BYTES,
  PROTOCOL_VERSION,
  TAG_BYTES,
} from "./constants";
import { ProtocolError } from "./errors";
import { isValidChunkSize } from "./files";
import { pad, unpad } from "./padding";

/**
 * What a sealed metadata record describes. Bound into the record, so a record
 * of one kind can never be opened as another. Files are the only kind so far.
 */
export type MetaKind = "file";

const KIND_BYTE: Record<MetaKind, number> = { file: 1 };

/** Everything about a file that the server must not learn. */
export interface FileMeta {
  name: string;
  /** MIME type as reported by the sender's browser. May be empty. Never trusted for rendering. */
  type: string;
  /** Plaintext size in bytes. */
  size: number;
  /** Last-modified time in milliseconds since the epoch, when known. */
  modified: number | null;
  /** Plaintext bytes per chunk. */
  chunkSize: number;
}

const MAX_NAME_LENGTH = 1024;
const MAX_TYPE_LENGTH = 255;

function metaAad(kind: MetaKind, id: Bytes): Bytes {
  return concat(utf8(Label.meta), Uint8Array.of(PROTOCOL_VERSION, KIND_BYTE[kind]), id);
}

/** Seals a JSON value with a caller-chosen nonce. Tests only: production code uses `sealMeta`. */
export async function sealMetaWithNonce(
  metaKey: CryptoKey,
  kind: MetaKind,
  id: Bytes,
  value: unknown,
  nonce: Bytes,
): Promise<Bytes> {
  if (id.length !== FILE_ID_BYTES || nonce.length !== NONCE_BYTES) {
    throw new ProtocolError("bad_argument", "record id or nonce has the wrong length");
  }
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: metaAad(kind, id), tagLength: TAG_BYTES * 8 },
    metaKey,
    pad(utf8(JSON.stringify(value)), META_PAD_BLOCK),
  );
  const out = concat(Uint8Array.of(PROTOCOL_VERSION), nonce, new Uint8Array(sealed));
  if (out.length > MAX_SEALED_META_BYTES) {
    throw new ProtocolError("bad_argument", "metadata is too large");
  }
  return out;
}

/** Seals a JSON value as `version ‖ nonce ‖ AES-256-GCM(padded JSON) ‖ tag`. */
export async function sealMeta(
  metaKey: CryptoKey,
  kind: MetaKind,
  id: Bytes,
  value: unknown,
): Promise<Bytes> {
  return sealMetaWithNonce(metaKey, kind, id, value, randomBytes(NONCE_BYTES));
}

export async function openMeta(
  metaKey: CryptoKey,
  kind: MetaKind,
  id: Bytes,
  sealed: Bytes,
): Promise<unknown> {
  if (id.length !== FILE_ID_BYTES) {
    throw new ProtocolError("bad_argument", "record id has the wrong length");
  }
  if (sealed.length < 1 + NONCE_BYTES + TAG_BYTES || sealed.length > MAX_SEALED_META_BYTES) {
    throw new ProtocolError("bad_format", "sealed metadata has an impossible length");
  }
  if (sealed[0] !== PROTOCOL_VERSION) {
    throw new ProtocolError("unsupported_version", "unknown metadata format version");
  }
  let padded: Bytes;
  try {
    padded = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: sealed.subarray(1, 1 + NONCE_BYTES),
          additionalData: metaAad(kind, id),
          tagLength: TAG_BYTES * 8,
        },
        metaKey,
        sealed.subarray(1 + NONCE_BYTES),
      ),
    );
  } catch {
    throw new ProtocolError("authentication_failed", "metadata failed authentication");
  }
  try {
    return JSON.parse(fromUtf8(unpad(padded, "metadata"))) as unknown;
  } catch (error) {
    if (error instanceof ProtocolError) throw error;
    throw new ProtocolError("bad_format", "metadata is not valid JSON");
  }
}

/**
 * Checks a decrypted file record. The sender is another participant, not a
 * trusted party, so every field is validated before use.
 */
export function parseFileMeta(value: unknown): FileMeta {
  const bad = (what: string): never => {
    throw new ProtocolError("bad_format", `file metadata rejected: ${what}`);
  };
  if (typeof value !== "object" || value === null) return bad("not an object");
  const record = value as Record<string, unknown>;
  if (record.v !== PROTOCOL_VERSION) {
    throw new ProtocolError("unsupported_version", "unknown file metadata version");
  }
  const { name, type, size, modified, chunkSize } = record;
  if (typeof name !== "string" || name.length === 0 || name.length > MAX_NAME_LENGTH) {
    return bad("name");
  }
  if (typeof type !== "string" || type.length > MAX_TYPE_LENGTH) return bad("type");
  if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) return bad("size");
  if (modified !== null && (typeof modified !== "number" || !Number.isFinite(modified))) {
    return bad("modified");
  }
  if (typeof chunkSize !== "number" || !isValidChunkSize(chunkSize)) return bad("chunk size");
  return { name, type, size, modified, chunkSize };
}

export async function sealFileMeta(
  metaKey: CryptoKey,
  fileId: Bytes,
  meta: FileMeta,
): Promise<Bytes> {
  // Round-trip through the validator so a client cannot produce a record it would itself reject.
  const checked = parseFileMeta({ v: PROTOCOL_VERSION, ...meta });
  return sealMeta(metaKey, "file", fileId, { v: PROTOCOL_VERSION, ...checked });
}

export async function openFileMeta(
  metaKey: CryptoKey,
  fileId: Bytes,
  sealed: Bytes,
): Promise<FileMeta> {
  return parseFileMeta(await openMeta(metaKey, "file", fileId, sealed));
}
