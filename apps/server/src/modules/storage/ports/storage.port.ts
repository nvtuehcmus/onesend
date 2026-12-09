import type { BlobBody, BlobListOptions, BlobPage, BlobStoreLimits } from "../storage.types";

export interface BlobStore {
  putStream(key: string, body: ReadableStream): Promise<number>;

  putBytes(key: string, bytes: Uint8Array): Promise<void>;

  get(key: string): Promise<BlobBody | null>;

  getBytes(key: string): Promise<Uint8Array | null>;

  delete(keys: readonly string[]): Promise<void>;

  list(options: BlobListOptions): Promise<BlobPage>;

  readonly limits: BlobStoreLimits;
}
