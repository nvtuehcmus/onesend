import type { FileEntry } from "@onesend/server/contract";
import type { FileMeta } from "@onesend/server/protocol";

import type { ChunkSink, SessionHandle } from "../../modules/transfer";
import {
  checkSameFile,
  deviceBudget,
  downloadFile,
  isAbort,
  isRetryable,
  MemoryBudget,
  TransferError,
  uploadFile,
} from "../../modules/transfer";
import { api } from "../../shared/lib/api";
import { deviceHints } from "../../shared/lib/device";
import { handleOf, keepsFileHandles, readAgain } from "../../shared/lib/file-handles";
import type { UploadRecord } from "../../shared/lib/upload-records";
import {
  forgetUploadRecord,
  loadChunkDigests,
  loadFileHandle,
  loadUploadRecord,
  loadUploadRecords,
  saveUploadRecord,
} from "../../shared/lib/upload-records";
import { Journal } from "./journal";
import { RetryTimers } from "./retry";

export interface OpenedFile {
  entry: FileEntry;
  meta: FileMeta | null;
  name: string;
  risky: boolean;
}

export interface TransferItem {
  key: string;
  direction: "upload" | "download";
  name: string;
  size: number;
  state: "queued" | "running" | "done" | "failed" | "cancelled";
  doneBytes: number;
  rate: number | null;
  compressed: boolean;
  nearby: boolean;
  error: unknown;
  fileId: string | null;
  retryIn: number | null;
}

export interface HalfSent {
  fileId: string;
  earlier: boolean;
  reopen: boolean;
  checking: boolean;
  checked: number;
  toCheck: number;
  error: unknown;
}

export interface NearbyCopy {
  receive: (sink: ChunkSink, onProgress: (receivedBytes: number) => void) => Promise<void>;
  cancel: () => void;
}

export interface TransfersOptions {
  retryDelaysMs?: readonly number[];
  chunkRetryBaseMs?: number;
}

let shared: MemoryBudget | null = null;

function sharedBudget(): MemoryBudget {
  shared ??= new MemoryBudget(deviceBudget(deviceHints()));
  return shared;
}

const DONE_LINGER_MS = 4000;

interface Source {
  file: File;
  chunkSize: number | undefined;
}

interface Kept {
  record: UploadRecord;
  earlier: boolean;
  handleFailed: boolean;
}

interface Check {
  checking: boolean;
  checked: number;
  toCheck: number;
  error: unknown;
  controller: AbortController | null;
}

export class Transfers {
  private readonly items = new Map<string, TransferItem>();
  private readonly sources = new Map<string, Source>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly listeners = new Set<() => void>();
  private snapshot: readonly TransferItem[] = [];
  private halfSent: ReadonlyMap<string, HalfSent> = new Map();
  private scheduled = false;
  private sweep: ReturnType<typeof setTimeout> | null = null;
  private uploads: Promise<void> = Promise.resolve();
  private readonly retries: RetryTimers;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private readonly kept = new Map<string, Kept>();
  private readonly checks = new Map<string, Check>();
  private readonly held = new Map<string, () => void>();
  private readonly claiming = new Map<string, AbortController>();
  private readonly reading = new Set<string>();
  private files: ReadonlyMap<string, FileEntry> | null = null;
  private readonly sent = new Map<string, File>();
  private readonly viewed = new Map<string, number>();

  onChange: () => void = () => undefined;

  onDeclared: (file: File, fileId: string, grant: string) => void = () => undefined;

  constructor(
    private readonly handle: SessionHandle,
    private readonly options: TransfersOptions = {},
  ) {
    this.retries = new RetryTimers((key) => this.resume(key), options.retryDelaysMs);
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): readonly TransferItem[] => this.snapshot;

  getHalfSent = (): ReadonlyMap<string, HalfSent> => this.halfSent;

  private patch(key: string, change: Partial<TransferItem>): void {
    const item = this.items.get(key);
    if (!item) return;
    this.items.set(key, { ...item, ...change });
    if (change.state === "done" || change.state === "failed" || change.state === "cancelled") {
      this.sweepSoon();
    }
    this.publish();
  }

  private sweepSoon(): void {
    if (this.sweep) clearTimeout(this.sweep);
    this.sweep = setTimeout(() => {
      this.sweep = null;
      const items = [...this.items.values()];
      if (items.some((item) => item.state === "queued" || item.state === "running")) return;
      for (const item of items) {
        if (item.state !== "done") continue;
        this.items.delete(item.key);
        this.sources.delete(item.key);
      }
      this.publish();
    }, DONE_LINGER_MS);
  }

  private publish(): void {
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      this.snapshot = [...this.items.values()];
      this.halfSent = this.listHalfSent();
      for (const listener of this.listeners) listener();
    });
  }

  watch(): () => void {
    const stop = new AbortController();
    const { signal } = stop;
    window.addEventListener("online", () => this.retries.wakeAll(), { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "visible") this.retries.wakeAll();
      },
      { signal },
    );
    loadUploadRecords(this.handle.code).then(
      (records) => {
        if (signal.aborted) return;
        for (const record of records) {
          if (!this.kept.has(record.fileId)) {
            this.kept.set(record.fileId, { record, earlier: true, handleFailed: false });
          }
          if (this.kept.get(record.fileId)?.earlier) this.claim(record.fileId);
        }
        this.publish();
      },
      () => undefined,
    );
    return () => {
      stop.abort();
      for (const [fileId, kept] of this.kept) {
        if (kept.earlier && !this.isLive(fileId)) this.release(fileId);
      }
    };
  }

  seeFiles(entries: readonly FileEntry[]): void {
    const files = new Map(entries.map((entry) => [entry.id, entry]));
    this.files = files;
    for (const [fileId, kept] of this.kept) {
      const entry = files.get(fileId);
      if (entry?.state === "complete" || (!entry && kept.earlier)) this.drop(fileId);
    }
    this.publish();
  }

  upload(file: File): void {
    this.enqueue(file, { fileId: null, chunkSize: undefined, name: file.name });
  }

  private enqueue(
    file: File,
    from: { fileId: string | null; chunkSize: number | undefined; name: string },
  ): void {
    const key = crypto.randomUUID();
    this.items.set(key, {
      key,
      direction: "upload",
      name: from.name,
      size: file.size,
      state: "queued",
      doneBytes: 0,
      rate: null,
      compressed: false,
      nearby: false,
      error: null,
      fileId: from.fileId,
      retryIn: null,
    });
    this.sources.set(key, { file, chunkSize: from.chunkSize });
    if (from.fileId !== null) this.sent.set(from.fileId, file);
    this.publish();
    this.uploads = this.uploads.then(() => this.runUpload(key));
  }

  resume(key: string): void {
    const item = this.items.get(key);
    if (!item || item.direction !== "upload" || !this.sources.has(key)) return;
    if (item.state !== "failed" && item.state !== "cancelled") return;
    this.retries.stop(key);
    this.patch(key, { state: "queued", error: null, retryIn: null });
    this.uploads = this.uploads.then(() => this.runUpload(key));
  }

  private async runUpload(key: string): Promise<void> {
    const item = this.items.get(key);
    const source = this.sources.get(key);
    if (!item || !source || item.state !== "queued") return;
    const { file } = source;
    const controller = new AbortController();
    this.controllers.set(key, controller);
    this.patch(key, { state: "running" });
    let chunksAtStart: number | null = null;
    let chunksNow = 0;
    const journal = new Journal(this.handle.code, file, item.fileId, {
      onRecord: (record) => {
        source.chunkSize = record.chunkSize;
        this.kept.set(record.fileId, { record, earlier: false, handleFailed: false });
      },
      onLost: (fileId) => {
        this.kept.delete(fileId);
        this.publish();
      },
    });
    try {
      await uploadFile({
        api,
        code: this.handle.code,
        ticket: this.handle.ticket,
        sessionKey: this.handle.sessionKey,
        source: { blob: file, name: file.name, type: file.type, modified: file.lastModified },
        resumeFileId: item.fileId ?? undefined,
        chunkSize: source.chunkSize,
        journal,
        budget: sharedBudget(),
        signal: controller.signal,
        retryBaseMs: this.options.chunkRetryBaseMs,
        onDeclared: (fileId, grant) => {
          this.patch(key, { fileId });
          this.sent.set(fileId, file);
          this.claim(fileId);
          this.onDeclared(file, fileId, grant);
          this.onChange();
        },
        onProgress: (progress) => {
          chunksAtStart ??= progress.chunksDone;
          chunksNow = progress.chunksDone;
          this.patch(key, {
            doneBytes: progress.sentBytes,
            rate: progress.bytesPerSecond,
            compressed: progress.compressedChunks > 0,
          });
        },
      });
      this.retries.forget(key);
      this.patch(key, { state: "done", doneBytes: file.size, rate: null });
      this.sources.delete(key);
      const fileId = this.items.get(key)?.fileId;
      if (fileId) this.drop(fileId);
    } catch (error) {
      if (isAbort(error)) this.patch(key, { state: "cancelled" });
      else {
        let retryIn: number | null = null;
        if (isRetryable(error)) {
          this.retries.schedule(key, chunksNow > (chunksAtStart ?? chunksNow));
          retryIn = this.retries.secondsLeft(key);
          this.tickWhileWaiting();
        }
        this.patch(key, { state: "failed", error, retryIn });
      }
    } finally {
      this.controllers.delete(key);
      this.onChange();
    }
  }

  private tickWhileWaiting(): void {
    this.ticker ??= setInterval(() => {
      for (const [key, item] of this.items) {
        if (item.retryIn === null) continue;
        const left = this.retries.secondsLeft(key);
        if (left !== item.retryIn) this.patch(key, { retryIn: left });
      }
      if (this.retries.size === 0 && this.ticker) {
        clearInterval(this.ticker);
        this.ticker = null;
      }
    }, 1000);
  }

  pickAgain(fileId: string, file: File): void {
    void this.resumeWith(fileId, file);
  }

  reopen(fileId: string): void {
    void this.readKept(fileId);
  }

  private async readKept(fileId: string): Promise<void> {
    const kept = this.kept.get(fileId);
    if (!kept?.record.handleKept || kept.handleFailed || !keepsFileHandles()) return;
    if (this.reading.has(fileId)) return;
    this.reading.add(fileId);
    let file: File;
    try {
      const handle = await loadFileHandle(this.handle.code, fileId);
      if (!handle) {
        throw new TransferError("read_denied", "the handle of the file was not kept");
      }
      file = await readAgain(handle);
    } catch (error) {
      kept.handleFailed = true;
      this.checks.set(fileId, { ...idleCheck(), error });
      this.publish();
      return;
    } finally {
      this.reading.delete(fileId);
    }
    await this.resumeWith(fileId, file);
  }

  private async resumeWith(fileId: string, file: File): Promise<void> {
    const kept = this.kept.get(fileId);
    if (!kept || this.isLive(fileId) || this.checks.get(fileId)?.checking) return;
    const check: Check = { ...idleCheck(), checking: true, controller: new AbortController() };
    this.checks.set(fileId, check);
    this.publish();
    try {
      const { record } = kept;
      await checkSameFile({
        api,
        code: this.handle.code,
        ticket: this.handle.ticket,
        fileId,
        blob: file,
        modified: file.lastModified,
        kept: {
          size: record.size,
          modified: record.modified,
          chunkSize: record.chunkSize,
          chunks: record.chunks,
          digests: await loadChunkDigests(this.handle.code, fileId),
        },
        signal: check.controller?.signal,
        onProgress: (checked, toCheck) => {
          check.checked = checked;
          check.toCheck = toCheck;
          this.publish();
        },
      });
    } catch (error) {
      if (this.checks.get(fileId) !== check) return;
      if (isAbort(error)) this.checks.delete(fileId);
      else this.checks.set(fileId, { ...idleCheck(), error });
      this.publish();
      return;
    }
    if (this.checks.get(fileId) !== check) return;
    this.checks.delete(fileId);
    const handle = await handleOf(file);
    if (handle) {
      kept.handleFailed = false;
      saveUploadRecord(kept.record, handle).then(
        (record) => {
          kept.record = record;
        },
        () => undefined,
      );
    }
    this.enqueue(file, { fileId, chunkSize: kept.record.chunkSize, name: kept.record.name });
  }

  private isLive(fileId: string): boolean {
    for (const item of this.items.values()) {
      if (item.direction === "upload" && item.fileId === fileId && item.state !== "done") {
        return true;
      }
    }
    return false;
  }

  private listHalfSent(): ReadonlyMap<string, HalfSent> {
    const half = new Map<string, HalfSent>();
    const files = this.files;
    if (!files) return half;
    for (const [fileId, kept] of this.kept) {
      const entry = files.get(fileId);
      if (entry?.state !== "uploading" || !entry.mine) continue;
      if (!this.held.has(fileId) || this.isLive(fileId)) continue;
      const check = this.checks.get(fileId) ?? idleCheck();
      half.set(fileId, {
        fileId,
        earlier: kept.earlier,
        reopen: kept.record.handleKept && !kept.handleFailed && keepsFileHandles(),
        checking: check.checking,
        checked: check.checked,
        toCheck: check.toCheck,
        error: check.error,
      });
    }
    return half;
  }

  private claim(fileId: string): void {
    if (this.held.has(fileId) || this.claiming.has(fileId)) return;
    const locks = globalThis.navigator?.locks;
    if (!locks) {
      this.held.set(fileId, () => undefined);
      this.claimed(fileId);
      return;
    }
    const controller = new AbortController();
    this.claiming.set(fileId, controller);
    locks
      .request(
        `onesend:upload:${this.handle.code}:${fileId}`,
        { signal: controller.signal },
        () =>
          new Promise<void>((letGo) => {
            this.claiming.delete(fileId);
            this.held.set(fileId, letGo);
            this.claimed(fileId);
          }),
      )
      .catch(() => {
        this.claiming.delete(fileId);
      });
  }

  private claimed(fileId: string): void {
    const kept = this.kept.get(fileId);
    if (!kept?.earlier) {
      this.publish();
      return;
    }
    loadUploadRecord(this.handle.code, fileId).then(
      (record) => {
        if (!this.held.has(fileId) || this.kept.get(fileId) !== kept) return;
        if (!record) {
          this.drop(fileId);
          this.publish();
          return;
        }
        kept.record = record;
        this.publish();
      },
      () => this.publish(),
    );
  }

  private release(fileId: string): void {
    this.claiming.get(fileId)?.abort();
    this.claiming.delete(fileId);
    this.held.get(fileId)?.();
    this.held.delete(fileId);
  }

  private drop(fileId: string): void {
    this.kept.delete(fileId);
    this.checks.get(fileId)?.controller?.abort();
    this.checks.delete(fileId);
    this.release(fileId);
    void forgetUploadRecord(this.handle.code, fileId).catch(() => undefined);
  }

  localFile(fileId: string): File | null {
    return this.sent.get(fileId) ?? null;
  }

  view(fileId: string): { ready: Promise<void>; stop: () => void } {
    const { code, ticket } = this.handle;
    this.viewed.set(fileId, (this.viewed.get(fileId) ?? 0) + 1);
    const ready = api.startDownload(code, ticket, fileId);
    let stopped = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      const left = (this.viewed.get(fileId) ?? 1) - 1;
      if (left > 0) this.viewed.set(fileId, left);
      else this.viewed.delete(fileId);
      ready.then(
        () => setTimeout(() => this.doneViewing(fileId), 0),
        () => undefined,
      );
    };
    return { ready, stop };
  }

  private doneViewing(fileId: string): void {
    for (const item of this.items.values()) {
      if (item.direction === "download" && item.fileId === fileId && item.state === "running") {
        return;
      }
    }
    void this.completeDownload(fileId);
  }

  private async completeDownload(fileId: string): Promise<void> {
    if (this.viewed.has(fileId)) return;
    await api.completeDownload(this.handle.code, this.handle.ticket, fileId).catch(() => undefined);
  }

  download(file: OpenedFile & { meta: FileMeta }, sink: ChunkSink): void {
    this.follow(file, false, (signal, onReceived) =>
      downloadFile({
        api: {
          startDownload: (code, ticket, fileId) => api.startDownload(code, ticket, fileId),
          getChunk: (...args) => api.getChunk(...args),
          completeDownload: (_code, _ticket, fileId) => this.completeDownload(fileId),
        },
        code: this.handle.code,
        ticket: this.handle.ticket,
        sessionKey: this.handle.sessionKey,
        entry: {
          id: file.entry.id,
          chunks: file.entry.chunks,
          chunkSize: file.entry.chunkSize,
          uploading: file.entry.state === "uploading",
        },
        meta: file.meta,
        sink,
        budget: sharedBudget(),
        signal,
        onProgress: ({ receivedBytes }) => onReceived(receivedBytes),
      }),
    );
  }

  downloadNearby(file: OpenedFile & { meta: FileMeta }, sink: ChunkSink, copy: NearbyCopy): void {
    this.follow(file, true, async (signal, onReceived) => {
      signal.addEventListener("abort", () => copy.cancel());
      try {
        await api.startDownload(this.handle.code, this.handle.ticket, file.entry.id);
      } catch (error) {
        await sink.abort(error).catch(() => undefined);
        throw error;
      }
      await copy.receive(sink, onReceived);
      await this.completeDownload(file.entry.id);
    });
  }

  private follow(
    file: OpenedFile & { meta: FileMeta },
    nearby: boolean,
    run: (signal: AbortSignal, onReceived: (receivedBytes: number) => void) => Promise<unknown>,
  ): void {
    const key = crypto.randomUUID();
    const controller = new AbortController();
    this.controllers.set(key, controller);
    this.items.set(key, {
      key,
      direction: "download",
      name: file.name,
      size: file.meta.size,
      state: "running",
      doneBytes: 0,
      rate: null,
      compressed: false,
      nearby,
      error: null,
      fileId: file.entry.id,
      retryIn: null,
    });
    this.publish();

    const startedAt = Date.now();
    run(controller.signal, (receivedBytes) => {
      const seconds = (Date.now() - startedAt) / 1000;
      let rate: number | null = null;
      if (seconds > 0.5) rate = receivedBytes / seconds;
      this.patch(key, { doneBytes: receivedBytes, rate });
    })
      .then(
        () => this.patch(key, { state: "done", doneBytes: file.meta.size, rate: null }),
        (error: unknown) => {
          if (isAbort(error)) this.patch(key, { state: "cancelled" });
          else this.patch(key, { state: "failed", error });
        },
      )
      .finally(() => {
        this.controllers.delete(key);
        this.onChange();
      });
  }

  cancel(key: string): void {
    const controller = this.controllers.get(key);
    if (controller) {
      controller.abort();
      return;
    }
    const item = this.items.get(key);
    if (item?.state === "queued") this.patch(key, { state: "cancelled" });
    else if (item?.state === "failed" && item.retryIn !== null) {
      this.retries.stop(key);
      this.patch(key, { state: "cancelled", retryIn: null });
    }
  }

  dismiss(key: string): void {
    this.cancel(key);
    this.retries.forget(key);
    this.items.delete(key);
    this.sources.delete(key);
    this.publish();
  }

  forgetFiles(fileIds: ReadonlySet<string>): void {
    for (const [key, item] of this.items) {
      if (item.fileId !== null && fileIds.has(item.fileId)) this.dismiss(key);
    }
    for (const fileId of fileIds) {
      this.sent.delete(fileId);
      if (this.kept.has(fileId)) this.drop(fileId);
    }
  }

  cancelAll(): void {
    for (const controller of this.controllers.values()) controller.abort();
    if (this.sweep) clearTimeout(this.sweep);
    this.sweep = null;
    this.retries.clear();
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    for (const check of this.checks.values()) check.controller?.abort();
    this.checks.clear();
    this.sent.clear();
    for (const fileId of [...this.held.keys(), ...this.claiming.keys()]) this.release(fileId);
  }
}

function idleCheck(): Check {
  return { checking: false, checked: 0, toCheck: 0, error: null, controller: null };
}
