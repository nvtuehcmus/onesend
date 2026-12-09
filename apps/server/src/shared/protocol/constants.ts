export const PROTOCOL_VERSION = 1;

export const SESSION_KEY_BYTES = 32;

export const LINK_SECRET_BYTES = 32;

export const OPEN_SECRET_BYTES = 32;

export const ACCESS_TOKEN_BYTES = 32;

export const FILE_ID_BYTES = 16;

export const NONCE_BYTES = 12;

export const TAG_BYTES = 16;

export const CHUNK_HEADER_BYTES = 2 + NONCE_BYTES;

export const CHUNK_OVERHEAD_BYTES = CHUNK_HEADER_BYTES + TAG_BYTES;

export const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;
export const MIN_CHUNK_SIZE = 64 * 1024;
export const MAX_CHUNK_SIZE = 64 * 1024 * 1024;

export const MAX_CHUNKS_PER_FILE = 0xffff_ffff;

export const Codec = {
  None: 0,
  DeflateRaw: 1,
  Zstd: 2,
} as const;
export type CodecId = (typeof Codec)[keyof typeof Codec];

export const META_PAD_BLOCK = 256;

export const MAX_SEALED_META_BYTES = 8 * 1024;

export const MAX_THUMB_PIXELS = 320;

export const MAX_THUMB_BYTES = 48 * 1024;

export const THUMB_PAD_BLOCK = 4 * 1024;

export const MIN_SEALED_THUMB_BYTES = 1 + NONCE_BYTES + THUMB_PAD_BLOCK + TAG_BYTES;
export const MAX_SEALED_THUMB_BYTES = MIN_SEALED_THUMB_BYTES + MAX_THUMB_BYTES;

export const MAX_NOTE_TEXT_BYTES = 64 * 1024;

export const MAX_SEALED_NOTE_BYTES = 1024 * 1024;

export const NOTE_PAD_BLOCK = 256;

export const PEER_ID_BYTES = 16;

export const MAX_SEALED_SIGNAL_BYTES = 12 * 1024;

export const Label = {
  metaKey: "onesend/v1/meta-key",
  fileKey: "onesend/v1/file-key",
  thumbKey: "onesend/v1/thumb-key",
  passwordKek: "onesend/v1/password/kek",
  passwordAccess: "onesend/v1/password/access",
  linkKek: "onesend/v1/link/kek",
  linkAccess: "onesend/v1/link/access",
  openKek: "onesend/v1/open/kek",
  verifier: "onesend/v1/verifier",
  chunk: "onesend/v1/chunk",
  meta: "onesend/v1/meta",
  thumb: "onesend/v1/thumb",
  wrap: "onesend/v1/wrap",
  signalKey: "onesend/v1/signal-key",
  signal: "onesend/v1/signal",
  noteKey: "onesend/v1/note-key",
  note: "onesend/v1/note",
} as const;
