import { ApiErrorCode } from "@onesend/server/contract";
import type { Bytes, FileMeta, SessionKey } from "@onesend/server/protocol";
import {
  chunkCount,
  chunkRange,
  deriveFileKey,
  fromHex,
  openChunk,
  sealedChunkLimit,
} from "@onesend/server/protocol";

import { ApiError, TransferError } from "../transfer.errors";
import type { ApiClient } from "./api";
import type { MemoryBudget } from "./budget";
import { chunksAtOnce, reserve } from "./budget";
import type { CodecSupport } from "./codec";
import { decompress, nativeCodecs } from "./codec";
import { sleep, throwIfAborted, withRetry } from "./flow";

export type DownloadApi = Pick<ApiClient, "startDownload" | "completeDownload" | "getChunk">;

export interface ChunkSink {
  write(bytes: Bytes): Promise<void>;
  close(): Promise<void>;
  abort(reason?: unknown): Promise<void>;
}

export interface DownloadEntry {
  id: string;
  chunks: number;
  chunkSize: number;
  uploading: boolean;
}

export interface DownloadProgress {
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
  meta: FileMeta;
  sink: ChunkSink;
  concurrency?: number;
  budget?: MemoryBudget;
  codecs?: CodecSupport;
  signal?: AbortSignal;
  onProgress?: (progress: DownloadProgress) => void;
  uploadWaitMs?: number;
  uploadPollMs?: number;
  retryBaseMs?: number;
}

const ARRIVING_REPORT_MS = 200;

interface Held {
  bytes: Bytes;
  release: () => void;
}

export async function downloadFile(options: DownloadOptions): Promise<void> {
  const { api, code, ticket, entry, meta, sink } = options;
  const codecs = options.codecs ?? nativeCodecs;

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

  await api.completeDownload(code, ticket, entry.id).catch(() => undefined);
}
