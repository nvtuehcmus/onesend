import type { FileEntry } from "@onesend/shared/contract";
import type { FileMeta } from "@onesend/shared/protocol";
import type { ChunkSink, SessionHandle } from "../../transfer";
import {
  checkSameFile,
  deviceBudget,
  downloadFile,
  isAbort,
  isRetryable,
  MemoryBudget,
  TransferError,
  uploadFile,
} from "../../transfer";

import { api } from "../../lib/api";
import { deviceHints } from "../../lib/device";
import { handleOf, keepsFileHandles, readAgain } from "../../lib/file-handles";
import type { UploadRecord } from "../../lib/upload-records";
import {
  forgetUploadRecord,
  loadChunkDigests,
  loadFileHandle,
  loadUploadRecord,
  loadUploadRecords,
  saveUploadRecord,
} from "../../lib/upload-records";
import { Journal } from "./journal";
import { RetryTimers } from "./retry";

/** A file of the session with its opened metadata. `meta` is null when it could not be read. */
export interface OpenedFile {
  entry: FileEntry;
  meta: FileMeta | null;
  /** Name safe to show and to save under. */
  name: string;
  /** The name says the file can run code when opened. */
  risky: boolean;
}

export interface TransferItem {
  key: string;
  direction: "upload" | "download";
  name: string;
  size: number;
  state: "queued" | "running" | "done" | "failed" | "cancelled";
  doneBytes: number;
  /** Bytes per second, when known. */
  rate: number | null;
  compressed: boolean;
  /** Coming straight from a device on the same network, not from the server. */
  nearby: boolean;
  error: unknown;
  /** Server id of the file, once it exists. Lets an upload resume. */
  fileId: string | null;
  /** Seconds until a stopped upload is tried again by itself; null when it is not waiting. */
  retryIn: number | null;
}

/**
 * A file this device was uploading and no longer holds: the page was
 * reloaded or closed, or the upload was put away. Picking the same file again,
 * or in Chrome and Edge letting the page read it again, sends the rest.
 */
export interface HalfSent {
  fileId: string;
  /** The page that began the upload is gone: it was reloaded or closed, or it crashed. */
  earlier: boolean;
  /**
   * The page kept the file's handle: one click asks the browser to read the
   * file again, instead of a pick. Never read on its own (see `readKept`).
   */
  reopen: boolean;
  /** The file picked again is being compared with what was sent. */
  checking: boolean;
  /** Plaintext bytes compared so far, out of `toCheck`. */
  checked: number;
  toCheck: number;
  /** Why the last try did not go on, such as another file picked; null when none failed. */
  error: unknown;
}

/** A device on the same network that offers a copy of a stored file. */
export interface NearbyCopy {
  /** Receives the copy into `sink`; settles when it is written whole or fails. */
  receive: (sink: ChunkSink, onProgress: (receivedBytes: number) => void) => Promise<void>;
  cancel: () => void;
}

/** Settings that tests change; the page keeps the defaults. */
export interface TransfersOptions {
  /** Waits before a stopped upload is tried again (see `RETRY_DELAYS_MS`). */
  retryDelaysMs?: readonly number[];
  /** First wait before one chunk is sent again, inside an upload. */
  chunkRetryBaseMs?: number;
}

/**
 * The chunk memory that every transfer on the page shares, whatever session
 * it belongs to: the memory is the device's. Sized once, from what the
 * browser tells about the device.
 */
let shared: MemoryBudget | null = null;

function sharedBudget(): MemoryBudget {
  shared ??= new MemoryBudget(deviceBudget(deviceHints()));
  return shared;
}

/**
 * How long finished transfers stay listed once nothing else is moving. After
 * that the files list says the rest, and the workspace stays clear.
 */
const DONE_LINGER_MS = 4000;

/** What the page holds to send a file: the file, and its chunk size when resuming. */
interface Source {
  file: File;
  chunkSize: number | undefined;
}

/** An upload this browser keeps a record of, in this session. */
interface Kept {
  record: UploadRecord;
  /** Begun by an earlier page of this browser, not by this one. */
  earlier: boolean;
  /** The kept handle failed once on this page: the file is picked instead. */
  handleFailed: boolean;
}

/** Comparing a file picked again, or what the last comparison found. */
interface Check {
  checking: boolean;
  checked: number;
  toCheck: number;
  error: unknown;
  controller: AbortController | null;
}

/**
 * The uploads and downloads of one session on this device. Lives outside
 * React so a re-render never interrupts a transfer; components read it through
 * `subscribe`, `getSnapshot` and `getHalfSent`.
 *
 * An upload keeps a record in this browser while it runs (`Journal`), so that
 * if the page goes, the next page offers to finish it. Every upload holds a
 * Web Lock named after its file while this page has it: two pages of the same
 * browser never send, or offer to finish, the same file.
 */
export class Transfers {
  private readonly items = new Map<string, TransferItem>();
  private readonly sources = new Map<string, Source>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly listeners = new Set<() => void>();
  private snapshot: readonly TransferItem[] = [];
  private halfSent: ReadonlyMap<string, HalfSent> = new Map();
  private scheduled = false;
  private sweep: ReturnType<typeof setTimeout> | null = null;
  /** Uploads run one file at a time; each file already moves several chunks at once. */
  private uploads: Promise<void> = Promise.resolve();
  private readonly retries: RetryTimers;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private readonly kept = new Map<string, Kept>();
  private readonly checks = new Map<string, Check>();
  /** Locks this page holds, by file id, with what lets each go. */
  private readonly held = new Map<string, () => void>();
  /** Locks this page waits for, by file id. */
  private readonly claiming = new Map<string, AbortController>();
  /** Half-sent files whose kept handle is being read again, by file id. */
  private readonly reading = new Set<string>();
  /** The session's files, as last listed. Null before the first list. */
  private files: ReadonlyMap<string, FileEntry> | null = null;
  /** The files sent from this page, by file id: they are shown from here, not from the server. */
  private readonly sent = new Map<string, File>();
  /** Files the page shows now, by id, with how many times over. */
  private readonly viewed = new Map<string, number>();

  /** Called when the session's file list may have changed. */
  onChange: () => void = () => undefined;

  /**
   * Called once the server knows an upload's file, with a grant to send what
   * goes with it: devices on the same network can be offered it, and it can
   * be given its picture.
   */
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

  /** The files of the session that this device left half-sent, by file id. */
  getHalfSent = (): ReadonlyMap<string, HalfSent> => this.halfSent;

  private patch(key: string, change: Partial<TransferItem>): void {
    const item = this.items.get(key);
    if (!item) return;
    this.items.set(key, { ...item, ...change });
    // Any end of a transfer may be the end of the batch: look again in a moment.
    if (change.state === "done" || change.state === "failed" || change.state === "cancelled") {
      this.sweepSoon();
    }
    this.publish();
  }

  /**
   * Clears finished transfers a moment after the last one ends. While any is
   * still queued or moving, the finished ones stay, so a batch is seen whole.
   * Failed and cancelled ones stay until dismissed: they may need a decision.
   */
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

  /** Progress arrives many times a second; publish at most once per frame. */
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

  /**
   * Starts what the page does by itself: it finds the uploads earlier pages
   * of this browser left half-sent in this session, and tries stopped uploads
   * again as soon as the network is back or the page is shown again. Returns
   * what stops it.
   */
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
      // Another page of this browser may offer them once this one stops.
      for (const [fileId, kept] of this.kept) {
        if (kept.earlier && !this.isLive(fileId)) this.release(fileId);
      }
    };
  }

  /** The session's files, as listed again. Lets go of records that are of no use any more. */
  seeFiles(entries: readonly FileEntry[]): void {
    const files = new Map(entries.map((entry) => [entry.id, entry]));
    this.files = files;
    for (const [fileId, kept] of this.kept) {
      const entry = files.get(fileId);
      // Complete, there is nothing to resume. Not listed, an upload of an
      // earlier page was deleted meanwhile; one of this page's may not be
      // listed yet.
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

  /** Continues an upload that failed or was cancelled, skipping what the server already has. */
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
    // Chunks the server held when this try began, and when it last reported.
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
        // The network or the server failed: it goes on by itself, later.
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

  /** Counts down the seconds of the uploads waiting to be tried again. */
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

  /**
   * Resumes a half-sent upload with the file picked again, once it is checked
   * to be the same file. Anything else is refused, and nothing is sent.
   */
  pickAgain(fileId: string, file: File): void {
    void this.resumeWith(fileId, file);
  }

  /** Resumes a half-sent upload by reading its file again through the kept handle. For a click. */
  reopen(fileId: string): void {
    void this.readKept(fileId);
  }

  /**
   * Reads a half-sent upload's file through its kept handle, then resumes it.
   * Only on a click: the browser may ask the person first, and reading a
   * handle back crashes some browsers, which must not happen each time the
   * page opens. If it fails, the file is picked instead.
   */
  private async readKept(fileId: string): Promise<void> {
    const kept = this.kept.get(fileId);
    if (!kept?.record.handleKept || kept.handleFailed || !keepsFileHandles()) return;
    // A second click while the browser asks would ask again.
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
      // Let go of meanwhile: deleted, finished elsewhere, or the session ended.
      if (this.checks.get(fileId) !== check) return;
      if (isAbort(error)) this.checks.delete(fileId);
      else this.checks.set(fileId, { ...idleCheck(), error });
      this.publish();
      return;
    }
    if (this.checks.get(fileId) !== check) return;
    this.checks.delete(fileId);
    // A handle that came with this pick is kept, for a next reload.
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

  /** Whether this page holds the file of an upload: it is listed in the transfers. */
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
      // Another page of this browser has it, or this one still holds the file.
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

  /**
   * Takes the Web Lock of an upload's file, waiting if another page of this
   * browser holds it. Kept until the file is complete or deleted, or this
   * page lets go of the session.
   */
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
        // Stopped waiting: this page let go of the file first.
        this.claiming.delete(fileId);
      });
  }

  private claimed(fileId: string): void {
    const kept = this.kept.get(fileId);
    if (!kept?.earlier) {
      this.publish();
      return;
    }
    // While this page waited, the page that held the lock may have finished
    // the file or let go of it: what this browser keeps now says which.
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

  /** Lets go of an upload's record: the file is complete or deleted. */
  private drop(fileId: string): void {
    this.kept.delete(fileId);
    this.checks.get(fileId)?.controller?.abort();
    this.checks.delete(fileId);
    this.release(fileId);
    void forgetUploadRecord(this.handle.code, fileId).catch(() => undefined);
  }

  /** A file this page sent, as it is on this device. Null for any other. */
  localFile(fileId: string): File | null {
    return this.sent.get(fileId) ?? null;
  }

  /**
   * Registers that this device looks at a file, which counts as downloading
   * it. `stop` is for when it no longer does: the server is told then, unless
   * the page still downloads the file. A session that ends after a number of
   * downloads thus stays while its last file is being looked at.
   */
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
        // A moment later, in case it is opened again at once.
        () => setTimeout(() => this.doneViewing(fileId), 0),
        () => undefined,
      );
    };
    return { ready, stop };
  }

  private doneViewing(fileId: string): void {
    for (const item of this.items.values()) {
      // That download tells the server itself, at its end.
      if (item.direction === "download" && item.fileId === fileId && item.state === "running") {
        return;
      }
    }
    void this.completeDownload(fileId);
  }

  /** Tells the server this device is done downloading a file, unless the page still shows it. */
  private async completeDownload(fileId: string): Promise<void> {
    if (this.viewed.has(fileId)) return;
    // Losing this call only delays the end of the session until its deadline.
    await api.completeDownload(this.handle.code, this.handle.ticket, fileId).catch(() => undefined);
  }

  download(file: OpenedFile & { meta: FileMeta }, sink: ChunkSink): void {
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
      nearby: false,
      error: null,
      fileId: file.entry.id,
      retryIn: null,
    });
    this.publish();

    const startedAt = Date.now();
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
      signal: controller.signal,
      onProgress: (progress) => {
        const seconds = (Date.now() - startedAt) / 1000;
        let rate: number | null = null;
        if (seconds > 0.5) rate = progress.receivedBytes / seconds;
        this.patch(key, {
          doneBytes: progress.receivedBytes,
          rate,
        });
      },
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

  /**
   * Downloads a file from a device on the same network that offers its copy:
   * nothing is fetched from the server, and it goes at the speed of the network.
   */
  downloadNearby(file: OpenedFile & { meta: FileMeta }, sink: ChunkSink, copy: NearbyCopy): void {
    const key = crypto.randomUUID();
    const controller = new AbortController();
    controller.signal.addEventListener("abort", () => copy.cancel());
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
      nearby: true,
      error: null,
      fileId: file.entry.id,
      retryIn: null,
    });
    this.publish();

    const startedAt = Date.now();
    const { code, ticket } = this.handle;
    // Counted like any download, so a session that ends after a number of
    // downloads still does; the bytes come from the nearby device.
    api
      .startDownload(code, ticket, file.entry.id)
      .then(
        () =>
          copy.receive(sink, (receivedBytes) => {
            const seconds = (Date.now() - startedAt) / 1000;
            let rate: number | null = null;
            if (seconds > 0.5) rate = receivedBytes / seconds;
            this.patch(key, {
              doneBytes: receivedBytes,
              rate,
            });
          }),
        async (error: unknown) => {
          await sink.abort(error).catch(() => undefined);
          throw error;
        },
      )
      .then(() => this.completeDownload(file.entry.id))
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

  /** Stops a transfer; an upload waiting to be tried again stops waiting. */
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

  /** Stops and drops the transfers of files that this device just deleted, and what it kept of them. */
  forgetFiles(fileIds: ReadonlySet<string>): void {
    for (const [key, item] of this.items) {
      if (item.fileId !== null && fileIds.has(item.fileId)) this.dismiss(key);
    }
    for (const fileId of fileIds) {
      this.sent.delete(fileId);
      if (this.kept.has(fileId)) this.drop(fileId);
    }
  }

  /**
   * Stops everything, for when the page leaves the session. What this browser
   * keeps about half-sent uploads stays, for the next page.
   */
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
