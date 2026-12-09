import type { Bytes, FileMeta, SessionKey } from "@onesend/server/protocol";
import {
  chunkCount,
  chunkRange,
  deriveFileKey,
  fromHex,
  openChunk,
  sealedChunkLimit,
} from "@onesend/server/protocol";

import { TransferError } from "../transfer.errors";
import type { ApiClient } from "./api";
import type { CodecSupport } from "./codec";
import { decompress, nativeCodecs } from "./codec";
import { throwIfAborted, withRetry } from "./flow";

export type ReaderApi = Pick<ApiClient, "getChunk">;

export interface SealedFileOptions {
  api: ReaderApi;
  code: string;
  ticket: string;
  sessionKey: SessionKey;
  entry: { id: string; chunks: number; chunkSize: number };
  meta: FileMeta;
  keep?: number;
  codecs?: CodecSupport;
  retryBaseMs?: number;
}

interface Chunk {
  opened: Promise<Bytes>;
  arrived: boolean;
  waiting: number;
  controller: AbortController;
}

export class SealedFile {
  readonly size: number;
  private readonly fileId: Bytes;
  private readonly key: Promise<CryptoKey>;
  private readonly codecs: CodecSupport;
  private readonly keep: number;
  private readonly chunks = new Map<number, Chunk>();
  private readonly wholes = new Set<AbortController>();

  constructor(private readonly options: SealedFileOptions) {
    const { entry, meta } = options;
    if (
      entry.chunkSize !== meta.chunkSize ||
      entry.chunks !== chunkCount(meta.size, meta.chunkSize)
    ) {
      throw new TransferError("bad_response", "the file's description does not match its metadata");
    }
    this.size = meta.size;
    this.fileId = fromHex(entry.id);
    this.key = deriveFileKey(options.sessionKey, this.fileId);
    this.codecs = options.codecs ?? nativeCodecs;
    this.keep = Math.max(1, options.keep ?? 3);
  }

  async read(start: number, end: number, signal?: AbortSignal): Promise<Bytes> {
    const { size, chunkSize } = this.options.meta;
    const to = Math.min(size, end);
    let at = Math.min(to, Math.max(0, start));
    const out = new Uint8Array(to - at);
    let filled = 0;
    while (at < to) {
      const index = Math.floor(at / chunkSize);
      const range = chunkRange(index, size, chunkSize);
      const bytes = await this.chunk(index, signal);
      const part = bytes.subarray(at - range.start, Math.min(to, range.end) - range.start);
      out.set(part, filled);
      filled += part.length;
      at += part.length;
    }
    return out;
  }

  async whole(
    mime: string,
    options: { signal?: AbortSignal; onProgress?: (bytes: number) => void } = {},
  ): Promise<Blob> {
    const { entry, meta } = this.options;
    const controller = new AbortController();
    const { signal } = controller;
    const stop = () => controller.abort();
    if (options.signal?.aborted) stop();
    options.signal?.addEventListener("abort", stop, { once: true });
    this.wholes.add(controller);
    const parts: Bytes[] = [];
    let done = 0;
    try {
      for (let index = 0; index < entry.chunks; index += 1) {
        throwIfAborted(signal);
        const range = chunkRange(index, meta.size, meta.chunkSize);
        const plain = range.end - range.start;
        const before = done;
        const bytes = await this.open(index, signal, (arrived) => {
          const share = (plain * arrived) / sealedChunkLimit(plain);
          options.onProgress?.(before + Math.min(plain, share));
        });
        parts.push(bytes);
        done += bytes.length;
        options.onProgress?.(done);
      }
    } finally {
      this.wholes.delete(controller);
      options.signal?.removeEventListener("abort", stop);
    }
    return new Blob(parts, { type: mime });
  }

  close(): void {
    for (const controller of this.wholes) controller.abort();
    for (const chunk of this.chunks.values()) chunk.controller.abort();
    this.chunks.clear();
  }

  private chunk(index: number, signal?: AbortSignal): Promise<Bytes> {
    let chunk = this.chunks.get(index);
    this.chunks.delete(index);
    chunk ??= this.fetch(index);
    this.chunks.set(index, chunk);
    return this.wait(index, chunk, signal);
  }

  private fetch(index: number): Chunk {
    const controller = new AbortController();
    const chunk: Chunk = {
      opened: this.open(index, controller.signal),
      arrived: false,
      waiting: 0,
      controller,
    };
    chunk.opened.then(
      () => {
        chunk.arrived = true;
        this.dropOld();
      },
      () => this.forget(index, chunk),
    );
    return chunk;
  }

  private wait(index: number, chunk: Chunk, signal?: AbortSignal): Promise<Bytes> {
    chunk.waiting += 1;
    return new Promise<Bytes>((resolve, reject) => {
      let over = false;
      const leave = () => {
        over = true;
        chunk.waiting -= 1;
        signal?.removeEventListener("abort", giveUp);
      };
      const giveUp = () => {
        leave();
        if (chunk.waiting === 0 && !chunk.arrived) {
          chunk.controller.abort();
          this.forget(index, chunk);
        }
        reject(new TransferError("aborted", "the read was cancelled"));
      };
      chunk.opened.then(
        (bytes) => {
          if (over) return;
          leave();
          resolve(bytes);
        },
        (error: unknown) => {
          if (over) return;
          leave();
          if (error instanceof Error) reject(error);
          else reject(new Error(String(error)));
        },
      );
      if (signal?.aborted) giveUp();
      else signal?.addEventListener("abort", giveUp);
    });
  }

  private async open(
    index: number,
    signal: AbortSignal,
    onProgress?: (bytes: number) => void,
  ): Promise<Bytes> {
    const { api, code, ticket, entry, meta } = this.options;
    const range = chunkRange(index, meta.size, meta.chunkSize);
    const sealed = await withRetry(
      () =>
        api.getChunk(code, ticket, entry.id, index, sealedChunkLimit(meta.chunkSize), {
          signal,
          onProgress,
        }),
      { signal, baseDelayMs: this.options.retryBaseMs },
    );
    const opened = await openChunk(
      await this.key,
      { fileId: this.fileId, index, final: range.final },
      sealed,
    );
    return decompress(opened.codec, opened.payload, range.end - range.start, this.codecs);
  }

  private forget(index: number, chunk: Chunk): void {
    if (this.chunks.get(index) === chunk) this.chunks.delete(index);
  }

  private dropOld(): void {
    const kept = [...this.chunks].filter(([, chunk]) => chunk.arrived && chunk.waiting === 0);
    for (const [index] of kept.slice(0, Math.max(0, this.chunks.size - this.keep))) {
      this.chunks.delete(index);
    }
  }
}
