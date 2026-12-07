import type { Bytes } from "@onesend/shared/protocol";
import { chunkRange, equalBytes } from "@onesend/shared/protocol";

import { TransferError } from "./errors";
import { throwIfAborted, withRetry } from "./flow";
import type { UploadApi } from "./upload";

/**
 * Resuming an upload with a file picked again, after the page lost the one it
 * was sending (a reload, a closed tab, a crash). The file must be the same:
 * the chunks the server already holds came from it, and the rest is read from
 * the new pick.
 */

/** SHA-256 of a chunk's plaintext: kept while uploading, to check a file picked again. */
export async function chunkDigest(plain: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", plain));
}

/** Whether the server holds chunk `index`, from the bitmap of `uploadStatus` (lowest bit first). */
export function isHeld(committed: Bytes, index: number): boolean {
  return (((committed[index >> 3] ?? 0) >> (index & 7)) & 1) === 1;
}

/** What was kept about the upload when it began, and as each chunk was sent. */
export interface KeptUpload {
  size: number;
  modified: number;
  chunkSize: number;
  chunks: number;
  /** SHA-256 of each chunk's plaintext, by chunk index. */
  digests: ReadonlyMap<number, Bytes>;
}

export interface CheckOptions {
  api: Pick<UploadApi, "uploadStatus">;
  code: string;
  ticket: string;
  fileId: string;
  /** The file picked again. */
  blob: Blob;
  modified: number;
  kept: KeptUpload;
  signal?: AbortSignal;
  /** Plaintext bytes compared so far, out of those the server holds. */
  onProgress?: (checkedBytes: number, totalBytes: number) => void;
}

/**
 * Checks that a file picked again is the one whose upload it resumes: the
 * same size and last modified time, and every chunk the server holds hashes
 * to what was kept for it. Throws `not_same_file` on any difference,
 * `unverifiable` if a held chunk has no hash kept, and `file_changed` if the
 * file cannot be read. Reads one chunk at a time.
 */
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
