import { ApiErrorCode } from "@onesend/shared/contract";
import type { Bytes, FileMeta, SessionKey } from "@onesend/shared/protocol";
import {
  chunkCount,
  chunkRange,
  deriveFileKey,
  fromHex,
  openChunk,
  sealedChunkLimit,
} from "@onesend/shared/protocol";

import type { ApiClient } from "./api";
import type { MemoryBudget } from "./budget";
import { chunksAtOnce, reserve } from "./budget";
import type { CodecSupport } from "./codec";
import { decompress, nativeCodecs } from "./codec";
import { ApiError, TransferError } from "./errors";
import { sleep, throwIfAborted, withRetry } from "./flow";

export type DownloadApi = Pick<ApiClient, "startDownload" | "completeDownload" | "getChunk">;

/**
 * Where decrypted bytes go: a file on disk, a streamed download, or memory.
 * `write` is called with the chunks in file order, one at a time, and the
 * download waits for each call: a slow sink slows the download down instead of
 * filling memory.
 */
export interface ChunkSink {
  write(bytes: Bytes): Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
}

export interface DownloadEntry {
  id: string;
  chunks: number;
  chunkSize: number;
  /** True while the sender is still uploading: missing chunks are waited for. */
  uploading: boolean;
}

export interface DownloadProgress {
  /**
   * Plaintext bytes handed to the sink, plus a share of the chunks still
   * arriving, so that on a slow line the count moves within a large chunk.
   */
  receivedBytes: number;
  totalBytes: number;
  chunksDone: number;
  chunks: number;
}

export interface DownloadOptions {
  api: DownloadApi;
  code: string;
  ticket: string;
  sessionKey: SessionKey;
  entry: DownloadEntry;
  /** The file's opened metadata. Sizes come from here, not from the server. */
  meta: FileMeta;
  sink: ChunkSink;
  concurrency?: number;
  /**
   * Chunk memory shared with the device's other transfers. A chunk waits for
   * room before it is fetched and holds it until the sink has taken it, so the
   * chunks fetched ahead never outgrow it, whatever chunk size the sender chose.
   */
  budget?: MemoryBudget;
  codecs?: CodecSupport;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
  /** How long to keep waiting for a chunk the sender has not uploaded yet. */
  uploadWaitMs?: number;
  /** Pause between checks for a chunk that is not there yet. */
  uploadPollMs?: number;
  /** First retry delay in milliseconds. */
  retryBaseMs?: number;
}

/** Progress is reported at most this often while chunks arrive. */
const ARRIVING_REPORT_MS = 200;

/** A fetched chunk, opened, with the room it holds in the budget. */
interface Held {
  bytes: Bytes;
  release: () => void;
}

/**
 * Downloads one file: fetch several chunks at once, open and decompress each,
 * and hand them to the sink in order. At most a few chunks are held in memory
 * whatever the size of the file.
 */
export async function downloadFile(options: DownloadOptions): Promise<void> {
  const { api, code, ticket, entry, meta, sink } = options;
  const codecs = options.codecs ?? nativeCodecs;

  // The server describes the file in the clear; the sealed metadata is what
  // the sender actually wrote. They must agree before anything is fetched.
  if (
    entry.chunkSize !== meta.chunkSize ||
    entry.chunks !== chunkCount(meta.size, meta.chunkSize)
  ) {
    throw new TransferError("bad_response", "the file's description does not match its metadata");
  }
  const concurrency = chunksAtOnce(options.budget, meta.chunkSize, options.concurrency ?? 4);

  const fileIdBytes = fromHex(entry.id);
  const fileKey = await deriveFileKey(options.sessionKey, fileIdBytes);
  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onOuterAbort, { once: true });
  const signal = controller.signal;

  let nextWrite = 0;
  let received = 0;
  // Plaintext share of each chunk fetched but not yet written, by index.
  const arriving = new Map<number, number>();
  let reportedAt = 0;
  const report = (): void => {
    reportedAt = Date.now();
    let partial = 0;
    for (const bytes of arriving.values()) partial += bytes;
    options.onProgress?.({
      receivedBytes: Math.min(meta.size, received + partial),
      totalBytes: meta.size,
      chunksDone: nextWrite,
      chunks: entry.chunks,
    });
  };

  const openFetched = async (
    index: number,
    range: { start: number; end: number; final: boolean },
  ): Promise<Bytes> => {
    const deadline = Date.now() + (options.uploadWaitMs ?? 10 * 60 * 1000);
    const sealed = await withRetry(
      async () => {
        for (;;) {
          try {
            return await api.getChunk(
              code,
              ticket,
              entry.id,
              index,
              sealedChunkLimit(meta.chunkSize),
              {
                signal,
                onProgress: (bytes) => {
                  const plain = range.end - range.start;
                  arriving.set(index, Math.min(plain, (plain * bytes) / sealedChunkLimit(plain)));
                  if (Date.now() - reportedAt >= ARRIVING_REPORT_MS) report();
                },
              },
            );
          } catch (error) {
            const missing = error instanceof ApiError && error.code === ApiErrorCode.notFound;
            if (!missing || !entry.uploading || Date.now() >= deadline) throw error;
            await sleep(options.uploadPollMs ?? 1500, signal);
          }
        }
      },
      { signal, baseDelayMs: options.retryBaseMs },
    );
    const opened = await openChunk(
      fileKey,
      { fileId: fileIdBytes, index, final: range.final },
      sealed,
    );
    return decompress(opened.codec, opened.payload, range.end - range.start, codecs);
  };

  const fetchChunk = async (index: number): Promise<Held> => {
    const range = chunkRange(index, meta.size, meta.chunkSize);
    // Asked for before anything awaits, so chunks queue for room in file order.
    const release = await reserve(options.budget, range.end - range.start, signal);
    try {
      return { bytes: await openFetched(index, range), release };
    } catch (error) {
      release();
      throw error;
    }
  };

  try {
    throwIfAborted(options.signal);
    await api.startDownload(code, ticket, entry.id);

    await new Promise<void>((resolve, reject) => {
      const ready = new Map<number, Held>();
      // Chunks fetched ahead of the write position are bounded, so a stalled
      // sink cannot make the download buffer the whole file.
      const maxAhead = concurrency + 2;
      let nextFetch = 0;
      let active = 0;
      let writing = false;
      let failed = false;
      let failure: unknown;

      const settle = (): void => {
        if (failed) {
          if (active === 0 && !writing) {
            if (failure instanceof Error) reject(failure);
            else reject(new Error(String(failure)));
          }
        } else if (nextWrite === entry.chunks) {
          resolve();
        }
      };
      const fail = (error: unknown): void => {
        if (!failed) {
          failed = true;
          failure = error;
          for (const held of ready.values()) held.release();
          ready.clear();
          controller.abort();
        }
        settle();
      };
      const drain = async (): Promise<void> => {
        if (writing) return;
        writing = true;
        try {
          while (!failed) {
            const held = ready.get(nextWrite);
            if (!held) break;
            ready.delete(nextWrite);
            // Counted before writing: a sink may transfer the buffer to
            // another thread, which leaves `bytes` empty here.
            const length = held.bytes.length;
            try {
              await sink.write(held.bytes);
            } finally {
              held.release();
            }
            arriving.delete(nextWrite);
            nextWrite += 1;
            received += length;
            report();
          }
        } catch (error) {
          writing = false;
          fail(error);
          return;
        }
        writing = false;
        pump();
      };
      const pump = (): void => {
        while (
          !failed &&
          active < concurrency &&
          nextFetch < entry.chunks &&
          nextFetch < nextWrite + maxAhead
        ) {
          const index = nextFetch++;
          active += 1;
          fetchChunk(index).then(
            (held) => {
              active -= 1;
              if (failed) {
                held.release();
                settle();
                return;
              }
              ready.set(index, held);
              void drain();
            },
            (error: unknown) => {
              active -= 1;
              fail(error);
            },
          );
        }
        settle();
      };
      pump();
    });

    await sink.close();
  } catch (error) {
    await sink.abort(error).catch(() => undefined);
    if (options.signal?.aborted) throw new TransferError("aborted", "the download was cancelled");
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", onOuterAbort);
  }

  // Tells a burn-after session that this download is over. Losing this call
  // only delays the burn until its deadline.
  await api.completeDownload(code, ticket, entry.id).catch(() => undefined);
}
