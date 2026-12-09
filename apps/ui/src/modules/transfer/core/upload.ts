import type { GrantResponse } from "@onesend/server/contract";
import { ApiErrorCode } from "@onesend/server/contract";
import type { Bytes, CodecId, SessionKey } from "@onesend/server/protocol";
import {
  chunkCount,
  chunkRange,
  Codec,
  DEFAULT_CHUNK_SIZE,
  deriveFileKey,
  deriveMetaKey,
  fromHex,
  generateFileId,
  sealChunk,
  sealFileMeta,
  toBase64Url,
  toHex,
} from "@onesend/server/protocol";

import { ApiError, TransferError } from "../transfer.errors";
import { CompressionAdvisor, PROBE_BYTES } from "./advisor";
import type { ApiClient } from "./api";
import type { MemoryBudget } from "./budget";
import { chunksAtOnce, reserve } from "./budget";
import type { CodecSupport } from "./codec";
import { compress, nativeCodecs, senderCodec } from "./codec";
import { ConcurrencyTuner, RateMeter, runQueue, throwIfAborted, withRetry } from "./flow";
import { chunkDigest, isHeld } from "./resume";

export type UploadApi = Pick<
  ApiClient,
  "declareFile" | "refreshGrant" | "uploadStatus" | "putChunk"
>;

export interface UploadSource {
  blob: Blob;
  name: string;
  type: string;
  modified: number | null;
}

export interface UploadProgress {
  fileId: string;
  sentBytes: number;
  totalBytes: number;
  chunksDone: number;
  chunks: number;
  bytesPerSecond: number | null;
  compressedChunks: number;
}

export interface UploadJournal {
  declared(fileId: string, chunkSize: number, chunks: number): Promise<void>;
  chunk(index: number, digest: Bytes): Promise<void>;
}

export interface UploadOptions {
  api: UploadApi;
  code: string;
  ticket: string;
  sessionKey: SessionKey;
  source: UploadSource;
  resumeFileId?: string;
  journal?: UploadJournal;
  chunkSize?: number;
  concurrency?: { min?: number; max?: number; start?: number };
  budget?: MemoryBudget;
  codecs?: CodecSupport;
  signal?: AbortSignal;
  onProgress?: (progress: UploadProgress) => void;
  onDeclared?: (fileId: string, grant: string) => void;
  now?: () => number;
  retryBaseMs?: number;
}

const GRANT_MARGIN_MS = 60_000;

const TUNE_INTERVAL_MS = 2_000;

export async function uploadFile(options: UploadOptions): Promise<{ fileId: string }> {
  const { api, code, ticket, source } = options;
  const now = options.now ?? Date.now;
  const size = source.blob.size;
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const chunks = chunkCount(size, chunkSize);
  let fileIdBytes: Bytes;
  if (options.resumeFileId) fileIdBytes = fromHex(options.resumeFileId);
  else fileIdBytes = generateFileId();
  const fileId = toHex(fileIdBytes);
  const fileKey = await deriveFileKey(options.sessionKey, fileIdBytes);

  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onOuterAbort, { once: true });
  const signal = controller.signal;

  try {
    throwIfAborted(options.signal);
    let grant: GrantResponse;
    const pending: number[] = [];
    if (options.resumeFileId) {
      const status = await api.uploadStatus(code, ticket, fileId);
      if (status.chunks !== chunks) {
        throw new TransferError("file_changed", "the file no longer matches the upload to resume");
      }
      for (let index = 0; index < chunks; index++) {
        if (!isHeld(status.committed, index)) pending.push(index);
      }
      grant = await api.refreshGrant(code, ticket, fileId);
    } else {
      const meta = await sealFileMeta(await deriveMetaKey(options.sessionKey), fileIdBytes, {
        name: source.name,
        type: source.type,
        size,
        modified: source.modified,
        chunkSize,
      });
      grant = await api.declareFile(code, ticket, {
        fileId,
        chunkSize,
        chunks,
        size,
        meta: toBase64Url(meta),
      });
      await options.journal?.declared(fileId, chunkSize, chunks);
      for (let index = 0; index < chunks; index++) pending.push(index);
    }
    options.onDeclared?.(fileId, grant.grant);

    const advisor = new CompressionAdvisor(
      senderCodec(options.codecs ?? nativeCodecs),
      source.name,
    );
    const tuner = new ConcurrencyTuner(
      options.concurrency?.min ?? 1,
      chunksAtOnce(options.budget, chunkSize, options.concurrency?.max ?? 6),
      options.concurrency?.start ?? 4,
    );
    const meter = new RateMeter();
    let lastTune = now();

    let chunksDone = chunks - pending.length;
    let doneBytes = 0;
    for (let index = 0; index < chunks; index++) {
      if (!pending.includes(index)) {
        const range = chunkRange(index, size, chunkSize);
        doneBytes += range.end - range.start;
      }
    }
    let compressedChunks = 0;
    const inFlight = new Map<number, number>();
    const emit = () => {
      let flying = 0;
      for (const bytes of inFlight.values()) flying += bytes;
      options.onProgress?.({
        fileId,
        sentBytes: Math.min(size, doneBytes + flying),
        totalBytes: size,
        chunksDone,
        chunks,
        bytesPerSecond: meter.rate(now()),
        compressedChunks,
      });
    };

    let renewal: Promise<void> | null = null;
    const currentGrant = async (): Promise<string> => {
      if (grant.grantExpiresAt - now() < GRANT_MARGIN_MS) {
        renewal ??= api
          .refreshGrant(code, ticket, fileId)
          .then((fresh) => {
            grant = fresh;
          })
          .finally(() => {
            renewal = null;
          });
        await renewal;
      }
      return grant.grant;
    };

    const sendChunk = async (index: number): Promise<void> => {
      const range = chunkRange(index, size, chunkSize);
      const plainLength = range.end - range.start;
      let plain: Bytes;
      try {
        plain = new Uint8Array(await source.blob.slice(range.start, range.end).arrayBuffer());
      } catch {
        throw new TransferError(
          "file_changed",
          "the file could not be read; was it moved or changed?",
        );
      }
      if (plain.length !== plainLength) {
        throw new TransferError("file_changed", "the file changed size while it was being sent");
      }
      if (options.journal) await options.journal.chunk(index, await chunkDigest(plain));

      let codec: CodecId = Codec.None;
      let payload = plain;
      if (advisor.shouldProbe(index, meter.rate(now()))) {
        let sample = plain;
        if (plain.length > PROBE_BYTES) sample = plain.subarray(0, PROBE_BYTES);
        let started = now();
        let packed = await compress(advisor.codec, sample);
        let whole = sample.length === plain.length;
        if (!whole && advisor.afterProbe(index, sample.length, packed.length)) {
          started = now();
          packed = await compress(advisor.codec, plain);
          whole = true;
        }
        if (whole && advisor.afterChunk(index, plain.length, packed.length, now() - started)) {
          codec = advisor.codec;
          payload = packed;
        }
      }

      const sealed = await sealChunk(
        fileKey,
        { fileId: fileIdBytes, index, final: range.final },
        codec,
        payload,
      );

      await withRetry(
        async () => {
          let reported = 0;
          try {
            for (let grantRetry = 0; ; grantRetry++) {
              try {
                await api.putChunk(code, fileId, index, await currentGrant(), sealed, {
                  signal,
                  onProgress: (bytes) => {
                    meter.add(bytes - reported, now());
                    reported = bytes;
                    inFlight.set(index, plainLength * (bytes / sealed.length));
                    emit();
                  },
                });
                break;
              } catch (error) {
                const expired =
                  error instanceof ApiError && error.code === ApiErrorCode.grantInvalid;
                if (!expired || grantRetry > 0) throw error;
                grant = { ...grant, grantExpiresAt: 0 };
              }
            }
          } finally {
            inFlight.delete(index);
          }
        },
        { signal, onRetry: () => tuner.failure(), baseDelayMs: options.retryBaseMs },
      );

      chunksDone += 1;
      doneBytes += plainLength;
      if (codec !== Codec.None) compressedChunks += 1;
      const rate = meter.rate(now());
      if (rate !== null && now() - lastTune >= TUNE_INTERVAL_MS) {
        lastTune = now();
        tuner.sample(rate);
      }
      emit();
    };

    const uploadChunk = async (index: number): Promise<void> => {
      throwIfAborted(signal);
      const range = chunkRange(index, size, chunkSize);
      const release = await reserve(options.budget, range.end - range.start, signal);
      try {
        await sendChunk(index);
      } finally {
        release();
      }
    };

    emit();
    await runQueue(
      pending,
      () => tuner.current,
      uploadChunk,
      () => controller.abort(),
    );
    return { fileId };
  } catch (error) {
    if (options.signal?.aborted) throw new TransferError("aborted", "the upload was cancelled");
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", onOuterAbort);
  }
}
