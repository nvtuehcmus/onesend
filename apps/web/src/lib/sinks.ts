import type { Bytes } from "@onesend/shared/protocol";
import type { ChunkSink } from "../transfer";

import type { PageMessage, RegisterDownload, WorkerMessage } from "../sw/protocol";

/**
 * Where a decrypted file goes. Three ways, best first:
 *
 * 1. a file the person picks, written directly (File System Access API);
 * 2. a streamed download through the service worker, written to disk by the
 *    browser as it arrives;
 * 3. memory, then a normal download, for small files when neither is possible.
 *
 * The first two never hold more than a chunk in memory.
 */

/** Largest file the in-memory fallback accepts. */
export const MEMORY_SINK_LIMIT = 512 * 1024 * 1024;

export type SinkKind = "file" | "stream" | "memory";

interface SaveFilePicker {
  showSaveFilePicker(options: { suggestedName: string }): Promise<FileSystemFileHandle>;
}

function hasFilePicker(target: Window): target is Window & SaveFilePicker {
  return "showSaveFilePicker" in target;
}

/*
 * The download worker answers only under `__DOWNLOAD_PATH__`, and that path is
 * its whole scope. A worker scoped to `/` is handed every request the app
 * makes, uploads and their bodies included: in Chromium that grew the tab by
 * about the size of each file sent (2.4 GB of memory for a 2 GB upload),
 * against a flat 0.5–0.7 GB without it. The page does not need to be under the
 * worker: it reaches it through the registration, and the hidden frame that
 * starts a download navigates into the scope.
 */

/** The download worker, once it runs; null where the browser has none. */
export async function downloadWorker(): Promise<ServiceWorker | null> {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration(__DOWNLOAD_PATH__);
  return registration?.active ?? null;
}

/** Registers the download worker. Called once when the app starts. */
export async function registerDownloadWorker(): Promise<void> {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
  try {
    // Earlier versions registered it for the whole site; that registration goes.
    for (const registration of await navigator.serviceWorker.getRegistrations()) {
      if (new URL(registration.scope).pathname === "/") await registration.unregister();
    }
    const scope = __DOWNLOAD_PATH__;
    const registration = await navigator.serviceWorker.register("/sw.js", { scope });
    // A browser looks for a newer worker as it opens a page in the scope, where the app has none.
    if (registration.active) await registration.update();
  } catch {
    // Downloads fall back to another sink.
  }
}

export class SinkUnavailableError extends Error {
  constructor() {
    super("this browser cannot save a file of this size");
    this.name = "SinkUnavailableError";
  }
}

/** The person closed the save dialog or stopped the download, or the app around the page refused it. */
export class SaveCancelledError extends Error {
  constructor() {
    super("saving was cancelled");
    this.name = "SaveCancelledError";
  }
}

/**
 * Opens the best available sink. Must be called directly from a click: the
 * file picker only opens in response to one. Without `pick`, as when one click
 * takes several files, it never opens: they go where the browser saves downloads.
 */
export async function openSink(
  name: string,
  size: number,
  pick = true,
): Promise<{ kind: SinkKind; sink: ChunkSink }> {
  if (pick && hasFilePicker(window)) {
    let handle: FileSystemFileHandle;
    try {
      handle = await window.showSaveFilePicker({ suggestedName: name });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new SaveCancelledError();
      }
      throw error;
    }
    return { kind: "file", sink: await fileSink(handle) };
  }
  const worker = await downloadWorker();
  if (worker) return { kind: "stream", sink: await streamSink(worker, name, size) };
  if (size <= MEMORY_SINK_LIMIT) return { kind: "memory", sink: memorySink(name) };
  throw new SinkUnavailableError();
}

async function fileSink(handle: FileSystemFileHandle): Promise<ChunkSink> {
  const writable = await handle.createWritable();
  return {
    write: (bytes) => writable.write(bytes),
    close: () => writable.close(),
    abort: (reason) => writable.abort(reason),
  };
}

async function streamSink(worker: ServiceWorker, name: string, size: number): Promise<ChunkSink> {
  const id = crypto.randomUUID();
  const channel = new MessageChannel();
  const port = channel.port1;

  // One credit per chunk the browser asked for. `write` waits for a credit,
  // which is how a slow disk slows the download instead of filling memory.
  let credits = 0;
  let cancelled = false;
  let wake: (() => void) | null = null;
  const registered = new Promise<void>((resolve) => {
    port.onmessage = (event) => {
      const message = event.data as WorkerMessage;
      if (message.type === "registered") resolve();
      else if (message.type === "pull") credits += 1;
      else cancelled = true;
      wake?.();
    };
  });
  worker.postMessage({ type: "download", id, name, size } satisfies RegisterDownload, [
    channel.port2,
  ]);
  await registered;

  // A hidden frame starts the download without navigating the app away.
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.src = `${__DOWNLOAD_PATH__}${id}`;
  document.body.append(frame);
  const cleanUp = () => {
    setTimeout(() => frame.remove(), 60_000);
    port.close();
  };

  const send = (message: PageMessage, transfer: Transferable[] = []) =>
    port.postMessage(message, transfer);

  return {
    async write(bytes: Bytes) {
      while (credits === 0 && !cancelled) {
        await new Promise<void>((resolve) => (wake = resolve));
      }
      if (cancelled) throw new SaveCancelledError();
      credits -= 1;
      // Transferred, not copied: the chunk leaves this thread's memory.
      send({ type: "chunk", bytes: bytes.buffer }, [bytes.buffer]);
    },
    close() {
      send({ type: "end" });
      cleanUp();
      return Promise.resolve();
    },
    abort() {
      send({ type: "abort" });
      cleanUp();
      return Promise.resolve();
    },
  };
}

function memorySink(name: string): ChunkSink {
  const parts: Bytes[] = [];
  return {
    write(bytes) {
      parts.push(bytes);
      return Promise.resolve();
    },
    close() {
      // The type is fixed so the browser never tries to display the file.
      const url = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      parts.length = 0;
      return Promise.resolve();
    },
    abort() {
      parts.length = 0;
      return Promise.resolve();
    },
  };
}
