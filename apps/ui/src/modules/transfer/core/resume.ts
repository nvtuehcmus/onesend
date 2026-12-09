import type { Bytes } from "@onesend/server/protocol";
import { chunkRange, equalBytes } from "@onesend/server/protocol";

import { TransferError } from "../transfer.errors";
import { throwIfAborted, withRetry } from "./flow";
import type { UploadApi } from "./upload";

export async function chunkDigest(plain: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", plain));
}

export function isHeld(committed: Bytes, index: number): boolean {
  return (((committed[index >> 3] ?? 0) >> (index & 7)) & 1) === 1;
}

export interface KeptUpload {
  size: number;
  modified: number;
  chunkSize: number;
  chunks: number;
  digests: ReadonlyMap<number, Bytes>;
}

export interface CheckOptions {
  api: Pick<UploadApi, "uploadStatus">;
  code: string;
  ticket: string;
  fileId: string;
  blob: Blob;
  modified: number;
  kept: KeptUpload;
  signal?: AbortSignal;
  onProgress?: (checkedBytes: number, totalBytes: number) => void;
}

export async function checkSameFile(options: CheckOptions): Promise<void> {
  const { api, code, ticket, fileId, blob, kept, signal } = options;
  const differs = () =>
    new TransferError("not_same_file", "the file picked is not the one being uploaded");
  if (blob.size !== kept.size || options.modified !== kept.modified) throw differs();

  const status = await withRetry(() => api.uploadStatus(code, ticket, fileId), { signal });
  if (status.chunks !== kept.chunks) throw differs();
  const held: number[] = [];
  let totalBytes = 0;
  for (let index = 0; index < status.chunks; index++) {
    if (!isHeld(status.committed, index)) continue;
    held.push(index);
    const range = chunkRange(index, kept.size, kept.chunkSize);
    totalBytes += range.end - range.start;
  }

  let checkedBytes = 0;
  options.onProgress?.(checkedBytes, totalBytes);
  for (const index of held) {
    throwIfAborted(signal);
    const digest = kept.digests.get(index);
    if (!digest) {
      throw new TransferError("unverifiable", `no hash was kept for chunk ${index}`);
    }
    const range = chunkRange(index, kept.size, kept.chunkSize);
    let plain: Bytes;
    try {
      plain = new Uint8Array(await blob.slice(range.start, range.end).arrayBuffer());
    } catch {
      throw new TransferError("file_changed", "the file could not be read");
    }
    if (!equalBytes(await chunkDigest(plain), digest)) throw differs();
    checkedBytes += plain.length;
    options.onProgress?.(checkedBytes, totalBytes);
  }
}
