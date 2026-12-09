import type { FileEntry } from "@onesend/server/contract";
import type { Bytes, FileMeta } from "@onesend/server/protocol";
import {
  deriveMetaKey,
  fromBase64Url,
  fromHex,
  generateSessionKeyBytes,
  importSessionKey,
  openFileMeta,
} from "@onesend/server/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionHandle } from "../../../modules/transfer";
import { ApiError, TransferError } from "../../../modules/transfer";
import { FakeServer, MemorySink } from "../../../modules/transfer/__test__/fake-server";
import type { UploadRecord } from "../../../shared/lib/upload-records";
import type { OpenedFile, TransferItem } from "../transfers";
import { Transfers } from "../transfers";

const fake = vi.hoisted(() => ({ server: null as FakeServer | null }));
vi.mock("../../../shared/lib/api", () => ({
  api: new Proxy(
    {},
    {
      get(_target, name) {
        const server = fake.server as unknown as Record<string | symbol, unknown>;
        const value = server[name];
        if (typeof value === "function") {
          return (value as (...args: unknown[]) => unknown).bind(server);
        }
        return value;
      },
    },
  ),
}));

const browser = vi.hoisted(() => ({
  records: new Map<string, UploadRecord>(),
  digests: new Map<string, Map<number, Bytes>>(),
}));
vi.mock("../../../shared/lib/upload-records", () => {
  const key = (code: string, fileId: string) => `${code}/${fileId}`;
  return {
    saveUploadRecord: (record: UploadRecord) => {
      const kept = { ...record, handleKept: false };
      browser.records.set(key(record.code, record.fileId), kept);
      return Promise.resolve(kept);
    },
    loadFileHandle: () => Promise.resolve(null),
    saveChunkDigest: (code: string, fileId: string, index: number, digest: Bytes) => {
      let digests = browser.digests.get(key(code, fileId));
      if (!digests) {
        digests = new Map();
        browser.digests.set(key(code, fileId), digests);
      }
      digests.set(index, digest);
      return Promise.resolve();
    },
    loadUploadRecords: (code: string) =>
      Promise.resolve([...browser.records.values()].filter((record) => record.code === code)),
    loadUploadRecord: (code: string, fileId: string) =>
      Promise.resolve(browser.records.get(key(code, fileId)) ?? null),
    loadChunkDigests: (code: string, fileId: string) =>
      Promise.resolve(new Map(browser.digests.get(key(code, fileId)) ?? [])),
    forgetUploadRecord: (code: string, fileId: string) => {
      browser.records.delete(key(code, fileId));
      browser.digests.delete(key(code, fileId));
      return Promise.resolve();
    },
    forgetUploadRecords: () => Promise.resolve(),
  };
});

const MiB = 1024 * 1024;
const MODIFIED = 1_764_547_200_000;

function noise(bytes: number): Bytes {
  const out = new Uint8Array(bytes);
  for (let offset = 0; offset < bytes; offset += 65_536) {
    crypto.getRandomValues(out.subarray(offset, Math.min(bytes, offset + 65_536)));
  }
  return out;
}

async function until(done: () => boolean): Promise<void> {
  await vi.waitFor(
    () => {
      if (!done()) throw new Error("not yet");
    },
    { timeout: 10_000, interval: 5 },
  );
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("uploads that stop, and go on", () => {
  let server: FakeServer;
  let handle: SessionHandle;
  let content: Bytes;
  const pages: Transfers[] = [];

  function openPage(options = {}): Transfers {
    const page = new Transfers(handle, { chunkRetryBaseMs: 1, ...options });
    page.watch();
    pages.push(page);
    return page;
  }

  function upload(page: Transfers): void {
    page.upload(new File([content], "film.mov", { lastModified: MODIFIED }));
  }

  function itemOf(page: Transfers): TransferItem | undefined {
    return page.getSnapshot().find((item) => item.direction === "upload");
  }

  function listed(): FileEntry[] {
    return [...server.files.entries()].map(([id, file]) => {
      let state: FileEntry["state"] = "uploading";
      if (file.chunks.size === file.declaration.chunks) state = "complete";
      return {
        id,
        chunkSize: file.declaration.chunkSize,
        chunks: file.declaration.chunks,
        committed: file.chunks.size,
        storedBytes: 0,
        state,
        meta: file.declaration.meta,
        mine: true,
        createdAt: 0,
      };
    });
  }

  async function leftHalfSent(): Promise<string> {
    const earlier = openPage();
    const put = server.putChunk.bind(server);
    server.putChunk = async (code, fileId, index, grant, sealed, options) => {
      if (index !== 2) return put(code, fileId, index, grant, sealed, options);
      await until(() => (server.files.get(fileId)?.chunks.size ?? 0) >= 2);
      throw new ApiError(400, "BAD_REQUEST");
    };
    upload(earlier);
    await until(() => itemOf(earlier)?.state === "failed");
    server.putChunk = put;
    const fileId = itemOf(earlier)?.fileId ?? "";
    expect(server.files.get(fileId)?.chunks.size).toBe(2);
    earlier.cancelAll();
    return fileId;
  }

  beforeEach(async () => {
    server = new FakeServer();
    fake.server = server;
    browser.records.clear();
    browser.digests.clear();
    content = noise(16 * MiB + 300);
    handle = {
      code: "12345678",
      ticket: "ticket",
      role: "owner",
      kind: "open",
      sessionKey: await importSessionKey(generateSessionKeyBytes()),
      linkSecret: null,
      expiresAt: Date.now() + 3_600_000,
    };
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      setTimeout(() => callback(0), 0),
    );
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
  });

  afterEach(() => {
    for (const page of pages.splice(0)) page.cancelAll();
    vi.unstubAllGlobals();
  });

  it("tries a stopped upload again as soon as the network is back, sending only what is missing", async () => {
    const page = openPage({ retryDelaysMs: [60_000] });
    let down = true;
    server.failPut = (index) => {
      if (index === 2 && down) return new ApiError(503, "unknown");
      return null;
    };
    upload(page);
    await until(() => itemOf(page)?.state === "failed");
    expect(itemOf(page)?.retryIn).toBe(60);
    const fileId = itemOf(page)?.fileId ?? "";
    const held = new Set(server.files.get(fileId)?.chunks.keys());
    expect(held.has(2)).toBe(false);

    down = false;
    server.puts.length = 0;
    window.dispatchEvent(new Event("online"));
    await until(() => itemOf(page)?.state === "done");
    expect(server.puts.filter((index) => held.has(index))).toEqual([]);
    expect(server.files.get(fileId)?.chunks.size).toBe(3);
    expect(browser.records.size).toBe(0);
  });

  it("does not try again an upload stopped by hand", async () => {
    const page = openPage({ retryDelaysMs: [60_000] });
    server.failPut = (index) => {
      if (index === 1) return new ApiError(503, "unknown");
      return null;
    };
    upload(page);
    await until(() => itemOf(page)?.retryIn !== null && itemOf(page)?.retryIn !== undefined);
    page.cancel(itemOf(page)?.key ?? "");
    await until(() => itemOf(page)?.state === "cancelled");
    expect(itemOf(page)?.retryIn).toBeNull();

    server.puts.length = 0;
    window.dispatchEvent(new Event("online"));
    await wait(50);
    expect(itemOf(page)?.state).toBe("cancelled");
    expect(server.puts).toEqual([]);
  });

  it("finishes an upload an earlier page left, once the same file is picked again", async () => {
    const fileId = await leftHalfSent();
    expect(browser.digests.get(`12345678/${fileId}`)?.size).toBeGreaterThanOrEqual(2);

    const next = openPage();
    next.seeFiles(listed());
    await until(() => next.getHalfSent().has(fileId));
    expect(next.getHalfSent().get(fileId)).toMatchObject({
      earlier: true,
      reopen: false,
      checking: false,
      error: null,
    });

    server.puts.length = 0;
    next.pickAgain(fileId, new File([content.slice()], "film.mov", { lastModified: MODIFIED }));
    await until(() => itemOf(next)?.state === "done");
    expect(server.puts).toEqual([2]);
    expect(server.files.get(fileId)?.chunks.size).toBe(3);
    expect(browser.records.size).toBe(0);
  });

  it("refuses another file of the same size and time, and sends nothing", async () => {
    const fileId = await leftHalfSent();
    const next = openPage();
    next.seeFiles(listed());
    await until(() => next.getHalfSent().has(fileId));

    const other = content.slice();
    other[5] = other[5]! ^ 0xff;
    server.puts.length = 0;
    next.pickAgain(fileId, new File([other], "film.mov", { lastModified: MODIFIED }));
    await until(() => next.getHalfSent().get(fileId)?.error !== null);
    expect(next.getHalfSent().get(fileId)?.error).toMatchObject({ code: "not_same_file" });
    expect(server.puts).toEqual([]);
    expect(itemOf(next)).toBeUndefined();
    expect(browser.records.size).toBe(1);
  });

  it("offers a half-sent file on one page of the browser at a time", async () => {
    const first = openPage();
    server.failPut = (index) => {
      if (index === 2) return new ApiError(400, "BAD_REQUEST");
      return null;
    };
    upload(first);
    await until(() => itemOf(first)?.state === "failed");
    const fileId = itemOf(first)?.fileId ?? "";

    const second = openPage();
    second.seeFiles(listed());
    await wait(50);
    expect(second.getHalfSent().has(fileId)).toBe(false);

    first.cancelAll();
    await until(() => second.getHalfSent().has(fileId));
  });

  it("lets go of what it kept about a file deleted meanwhile", async () => {
    const fileId = await leftHalfSent();
    server.files.delete(fileId);
    const next = openPage();
    await until(() => {
      next.seeFiles(listed());
      return browser.records.size === 0;
    });
    expect(next.getHalfSent().size).toBe(0);
  });
});

describe("files that are looked at", () => {
  const CONTENT = noise(2000);
  let server: FakeServer;
  let page: Transfers;
  let sent: File;
  let declared: [file: File, fileId: string, grant: string][];
  let fileId: string;
  let file: OpenedFile & { meta: FileMeta };

  beforeEach(async () => {
    server = new FakeServer();
    fake.server = server;
    browser.records.clear();
    browser.digests.clear();
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
      setTimeout(() => callback(0), 0),
    );
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    const sessionKey = await importSessionKey(generateSessionKeyBytes());
    page = new Transfers({
      code: "12345678",
      ticket: "ticket",
      role: "owner",
      kind: "open",
      sessionKey,
      linkSecret: null,
      expiresAt: Date.now() + 3_600_000,
    });
    declared = [];
    page.onDeclared = (...told) => declared.push(told);
    sent = new File([CONTENT], "bien.jpg", { lastModified: MODIFIED });
    page.upload(sent);
    await until(() => page.getSnapshot()[0]?.state === "done");
    fileId = page.getSnapshot()[0]?.fileId ?? "";
    const { declaration } = server.files.get(fileId)!;
    file = {
      entry: {
        id: fileId,
        chunkSize: declaration.chunkSize,
        chunks: declaration.chunks,
        committed: declaration.chunks,
        storedBytes: 0,
        state: "complete",
        meta: declaration.meta,
        mine: false,
        createdAt: 0,
      },
      name: "bien.jpg",
      risky: false,
      meta: await openFileMeta(
        await deriveMetaKey(sessionKey),
        fromHex(fileId),
        fromBase64Url(declaration.meta),
      ),
    };
  });

  afterEach(() => {
    page.cancelAll();
    vi.unstubAllGlobals();
  });

  it("are shown from this device when this page sent them", () => {
    expect(page.localFile(fileId)).toBe(sent);
    expect(page.localFile("00".repeat(16))).toBeNull();
  });

  it("were told of when they began to be sent, with a grant to send what goes with them", () => {
    expect(declared).toEqual([[sent, fileId, expect.stringMatching(/^grant:/)]]);
  });

  it("count as downloaded, until they are closed", async () => {
    const view = page.view(fileId);
    await view.ready;
    await wait(20);
    expect(server.downloadsStarted).toBe(1);
    expect(server.downloadsCompleted).toBe(0);
    view.stop();
    view.stop();
    await until(() => server.downloadsCompleted === 1);
    await wait(20);
    expect(server.downloadsCompleted).toBe(1);
  });

  it("stay while they are open, even when they are downloaded meanwhile", async () => {
    const view = page.view(fileId);
    await view.ready;
    const sink = new MemorySink();
    page.download(file, sink);
    await until(() => sink.closed);
    await wait(20);
    expect(server.downloadsCompleted).toBe(0);
    view.stop();
    await until(() => server.downloadsCompleted === 1);
  });

  it("leave it to a running download to say when it is over", async () => {
    const view = page.view(fileId);
    await view.ready;
    const sink = new MemorySink();
    let release: () => void = () => undefined;
    sink.beforeWrite = () => new Promise((resolve) => (release = resolve));
    page.download(file, sink);
    await wait(20);
    view.stop();
    await wait(20);
    expect(server.downloadsCompleted).toBe(0);
    release();
    await until(() => server.downloadsCompleted === 1);
    expect(sink.bytes()).toEqual(CONTENT);
  });

  it("opened again at once are not told to be over", async () => {
    const first = page.view(fileId);
    await first.ready;
    first.stop();
    const second = page.view(fileId);
    await second.ready;
    await wait(20);
    expect(server.downloadsCompleted).toBe(0);
    second.stop();
    await until(() => server.downloadsCompleted === 1);
  });

  it("that may not be downloaded any more are not told to be over", async () => {
    server.startDownload = () => Promise.reject(new ApiError(403, "LIMIT_DOWNLOADS"));
    const view = page.view(fileId);
    await expect(view.ready).rejects.toMatchObject({ code: "LIMIT_DOWNLOADS" });
    view.stop();
    await wait(20);
    expect(server.downloadsCompleted).toBe(0);
  });

  function downloaded(): TransferItem | undefined {
    return page.getSnapshot().find((item) => item.direction === "download");
  }

  it("come from a nearby device that has a copy, and count as downloaded all the same", async () => {
    const sink = new MemorySink();
    page.downloadNearby(file, sink, {
      receive: async (into, onProgress) => {
        await into.write(CONTENT);
        onProgress(CONTENT.length);
      },
      cancel: () => undefined,
    });
    await until(() => downloaded()?.state === "done");
    expect(downloaded()).toMatchObject({ nearby: true, doneBytes: CONTENT.length });
    expect(sink.bytes()).toEqual(CONTENT);
    expect(server.downloadsStarted).toBe(1);
    expect(server.downloadsCompleted).toBe(1);
  });

  it("stop coming from a nearby device when the download is cancelled", async () => {
    let stop: ((error: unknown) => void) | null = null;
    page.downloadNearby(file, new MemorySink(), {
      receive: () => new Promise((_resolve, reject) => (stop = reject)),
      cancel: () => stop?.(new TransferError("aborted", "cancelled")),
    });
    await until(() => stop !== null && downloaded()?.state === "running");
    page.cancel(downloaded()!.key);
    await until(() => downloaded()?.state === "cancelled");
    expect(server.downloadsCompleted).toBe(0);
  });

  it("that may not be downloaded any more do not come from a nearby device either", async () => {
    server.startDownload = () => Promise.reject(new ApiError(403, "LIMIT_DOWNLOADS"));
    const sink = new MemorySink();
    const receive = vi.fn(() => Promise.resolve());
    page.downloadNearby(file, sink, { receive, cancel: () => undefined });
    await until(() => downloaded()?.state === "failed");
    expect(downloaded()?.error).toMatchObject({ code: "LIMIT_DOWNLOADS" });
    expect(sink.aborted).toBe(true);
    expect(receive).not.toHaveBeenCalled();
  });
});
