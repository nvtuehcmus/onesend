/**
 * Where sealed bytes are kept: chunks, sealed metadata and key slots.
 * Everything stored here is ciphertext or public parameters; the store is
 * never trusted with a key.
 */
export interface BlobStore {
  /**
   * Stores a stream without buffering it. The stream must have a known length
   * (an HTTP request body with a `Content-Length`). Resolves with the stored size.
   */
  putStream(key: string, body: ReadableStream): Promise<number>;

  /** Stores a small record held in memory. */
  putBytes(key: string, bytes: Uint8Array): Promise<void>;

  /** Opens a blob for streaming. Null when the key does not exist. */
  get(key: string): Promise<BlobBody | null>;

  /** Reads a small blob fully into memory. Null when the key does not exist. */
  getBytes(key: string): Promise<Uint8Array | null>;

  /** Deletes up to `limits.deleteBatch` keys. Missing keys are not an error. */
  delete(keys: readonly string[]): Promise<void>;

  /** Lists keys under a prefix, at most `limits.listPage` per call. */
  list(options: BlobListOptions): Promise<BlobPage>;

  readonly limits: BlobStoreLimits;
}

export interface BlobBody {
  /** A stream of bytes. */
  body: ReadableStream;
  size: number;
}

export interface BlobInfo {
  key: string;
  size: number;
  /** When the blob was written, in milliseconds since the epoch. */
  uploadedAt: number;
}

export interface BlobListOptions {
  prefix: string;
  /** Value of `cursor` from the previous page. */
  cursor?: string | null;
  limit?: number;
  /** Group keys at this character and report the groups in `prefixes`. */
  delimiter?: string;
}

export interface BlobPage {
  blobs: BlobInfo[];
  /** Key groups found when a delimiter was given. */
  prefixes: string[];
  /** Pass to the next call to continue. Null when the listing is complete. */
  cursor: string | null;
}

export interface BlobStoreLimits {
  /** Most keys one `delete` call accepts. */
  deleteBatch: number;
  /** Most entries one `list` call returns. */
  listPage: number;
}
