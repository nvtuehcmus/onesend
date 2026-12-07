import type { DeclareFileRequest, GrantResponse } from "@onesend/shared/contract";
import type { Bytes } from "@onesend/shared/protocol";

import type { ChunkRequestOptions } from "../api";
import type { ChunkSink, DownloadApi } from "../download";
import { ApiError } from "../errors";
import type { UploadApi } from "../upload";

interface StoredFile {
  declaration: DeclareFileRequest;
  chunks: Map<number, Bytes>;
}

/**
 * An in-memory stand-in for the API, just faithful enough to exercise the
 * transfer engine: it stores sealed chunks, expires grants, and can be told to
 * fail or to misbehave.
 */
export class FakeServer implements UploadApi, DownloadApi {
  readonly files = new Map<string, StoredFile>();
  readonly puts: number[] = [];
  now: () => number = Date.now;
  grantLifetimeMs = 600_000;
  refreshes = 0;
  downloadsStarted = 0;
  downloadsCompleted = 0;

  /** Return an error to make a chunk upload fail; `attempt` starts at 1. */
  failPut: (index: number, attempt: number) => Error | null = () => null;
  /** Lets a test serve something other than what was stored. */
  serve: (file: StoredFile, index: number) => Bytes | undefined = (file, index) =>
    file.chunks.get(index);

  private readonly attempts = new Map<number, number>();

  private grant(): GrantResponse {
    const grantExpiresAt = this.now() + this.grantLifetimeMs;
    return { grant: `grant:${grantExpiresAt}`, grantExpiresAt };
  }

  declareFile(_code: string, _ticket: string, request: DeclareFileRequest): Promise<GrantResponse> {
    if (this.files.has(request.fileId)) return Promise.reject(new ApiError(400, "BAD_REQUEST"));
    this.files.set(request.fileId, { declaration: request, chunks: new Map() });
    return Promise.resolve(this.grant());
  }

  refreshGrant(_code: string, _ticket: string, fileId: string): Promise<GrantResponse> {
    if (!this.files.has(fileId)) return Promise.reject(new ApiError(404, "NOT_FOUND"));
    this.refreshes += 1;
    return Promise.resolve(this.grant());
  }

  uploadStatus(
    _code: string,
    _ticket: string,
    fileId: string,
  ): Promise<{ chunks: number; committed: Bytes }> {
    const file = this.files.get(fileId);
    if (!file) return Promise.reject(new ApiError(404, "NOT_FOUND"));
    const committed = new Uint8Array(Math.ceil(file.declaration.chunks / 8));
    for (const index of file.chunks.keys()) {
      committed[index >> 3] = committed[index >> 3]! | (1 << (index & 7));
    }
    return Promise.resolve({ chunks: file.declaration.chunks, committed });
  }

  putChunk(
    _code: string,
    fileId: string,
    index: number,
    grant: string,
    sealed: Bytes,
    options: ChunkRequestOptions = {},
  ): Promise<void> {
    if (options.signal?.aborted) {
      return Promise.reject(new DOMException("aborted", "AbortError"));
    }
    const expiresAt = Number(grant.split(":")[1]);
    if (!(expiresAt > this.now())) return Promise.reject(new ApiError(403, "GRANT_INVALID"));
    const file = this.files.get(fileId);
    if (!file) return Promise.reject(new ApiError(409, "CHUNK_REJECTED"));

    const attempt = (this.attempts.get(index) ?? 0) + 1;
    this.attempts.set(index, attempt);
    const failure = this.failPut(index, attempt);
    if (failure) return Promise.reject(failure);

    this.puts.push(index);
    file.chunks.set(index, sealed.slice());
    options.onProgress?.(sealed.length);
    return Promise.resolve();
  }

  startDownload(): Promise<void> {
    this.downloadsStarted += 1;
    return Promise.resolve();
  }

  completeDownload(): Promise<void> {
    this.downloadsCompleted += 1;
    return Promise.resolve();
  }

  getChunk(
    _code: string,
    _ticket: string,
    fileId: string,
    index: number,
    maxBytes: number,
    _options: ChunkRequestOptions = {},
  ): Promise<Bytes> {
    const file = this.files.get(fileId);
    let chunk: Bytes | undefined;
    if (file) chunk = this.serve(file, index);
    if (!chunk) return Promise.reject(new ApiError(404, "NOT_FOUND"));
    if (chunk.length > maxBytes)
      return Promise.reject(new Error("chunk exceeds the caller's bound"));
    return Promise.resolve(chunk.slice());
  }
}

/** Collects a download in memory and records how the sink was used. */
export class MemorySink implements ChunkSink {
  readonly parts: Bytes[] = [];
  closed = false;
  aborted = false;
  /** Lets a test slow the sink down to observe backpressure. */
  beforeWrite: () => Promise<void> = () => Promise.resolve();

  async write(bytes: Bytes): Promise<void> {
    await this.beforeWrite();
    this.parts.push(bytes);
  }

  close(): Promise<void> {
    this.closed = true;
    return Promise.resolve();
  }

  abort(): Promise<void> {
    this.aborted = true;
    return Promise.resolve();
  }

  bytes(): Uint8Array {
    const total = this.parts.reduce((sum, part) => sum + part.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of this.parts) {
      out.set(part, offset);
      offset += part.length;
    }
    return out;
  }
}
