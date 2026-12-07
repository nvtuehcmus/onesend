/**
 * Numbers and labels fixed by protocol version 1 (see docs/PROTOCOL.md).
 * Changing any of them makes existing sessions unreadable: add a new version instead.
 */

export const PROTOCOL_VERSION = 1;

/** Root secret of a session, generated in the creator's browser. */
export const SESSION_KEY_BYTES = 32;

/** Secret carried after `#` in the share link of an end-to-end (link) session. */
export const LINK_SECRET_BYTES = 32;

/**
 * Secret of an open slot: kept by the server and handed to every device that
 * enters with the session code alone. See `createOpenSlot`.
 */
export const OPEN_SECRET_BYTES = 32;

/** What a client presents to the server to be let into a session. */
export const ACCESS_TOKEN_BYTES = 32;

/** Random identifier of a file inside a session. */
export const FILE_ID_BYTES = 16;

/** AES-GCM nonce, drawn at random for every sealed record. */
export const NONCE_BYTES = 12;

/** AES-GCM authentication tag. */
export const TAG_BYTES = 16;

/** Sealed chunk header: version byte, codec byte, nonce. */
export const CHUNK_HEADER_BYTES = 2 + NONCE_BYTES;

/** Bytes a sealed chunk adds on top of its payload. */
export const CHUNK_OVERHEAD_BYTES = CHUNK_HEADER_BYTES + TAG_BYTES;

/** Plaintext bytes per chunk unless the sender picks another size. */
export const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024;
export const MIN_CHUNK_SIZE = 64 * 1024;
export const MAX_CHUNK_SIZE = 64 * 1024 * 1024;

/** A chunk index travels as an unsigned 32-bit integer. */
export const MAX_CHUNKS_PER_FILE = 0xffff_ffff;

/** How a chunk payload was transformed before sealing. */
export const Codec = {
  None: 0,
  DeflateRaw: 1,
  Zstd: 2,
} as const;
export type CodecId = (typeof Codec)[keyof typeof Codec];

/** Sealed metadata is padded to a multiple of this, so its size hides the name length. */
export const META_PAD_BLOCK = 256;

/** Upper bound for one sealed metadata record. */
export const MAX_SEALED_META_BYTES = 8 * 1024;

/** The longer side of a thumbnail at most (section 7.1), in pixels. */
export const MAX_THUMB_PIXELS = 320;

/** The largest JPEG a thumbnail may be. */
export const MAX_THUMB_BYTES = 48 * 1024;

/** Sealed thumbnails are padded to a multiple of this, so their size says little about the picture. */
export const THUMB_PAD_BLOCK = 4 * 1024;

/** Bounds for one sealed thumbnail: version byte, nonce, padded JPEG, tag. Padding adds at least a byte. */
export const MIN_SEALED_THUMB_BYTES = 1 + NONCE_BYTES + THUMB_PAD_BLOCK + TAG_BYTES;
export const MAX_SEALED_THUMB_BYTES = MIN_SEALED_THUMB_BYTES + MAX_THUMB_BYTES;

/** The longest text a shared note holds, in UTF-8 bytes. Editors refuse input beyond it. */
export const MAX_NOTE_TEXT_BYTES = 64 * 1024;

/** Upper bound for one sealed note message (section 11): an update, a snapshot or a state vector. */
export const MAX_SEALED_NOTE_BYTES = 1024 * 1024;

/** Sealed note messages are padded to a multiple of this, so their size hides the length of an edit. */
export const NOTE_PAD_BLOCK = 256;

/** Random identifier a device takes for one connection to the session's event stream. */
export const PEER_ID_BYTES = 16;

/** Upper bound for one sealed signalling message (section 10). */
export const MAX_SEALED_SIGNAL_BYTES = 12 * 1024;

/** Domain-separation labels. Every derived key and every sealed record is bound to one. */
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
