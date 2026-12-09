import type { Bytes } from "@onesend/server/protocol";

import type { ChunkSink } from "../../transfer";
import { SaveCancelledError, SinkUnavailableError } from "../download.errors";
import type { PageMessage, RegisterDownload, WorkerMessage } from "../ports/download.port";

export const MEMORY_SINK_LIMIT = 512 * 1024 * 1024;

export type SinkKind = "file" | "stream" | "memory";

interface SaveFilePicker {
  showSaveFilePicker(options: { suggestedName: string }): Promise<FileSystemFileHandle>;
}

function hasFilePicker(target: Window): target is Window & SaveFilePicker {
  return "showSaveFilePicker" in target;
}

export async function downloadWorker(): Promise<ServiceWorker | null> {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration(__DOWNLOAD_PATH__);
  return registration?.active ?? null;
}

export async function registerDownloadWorker(): Promise<void> {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) return;
  try {
    for (const registration of await navigator.serviceWorker.getRegistrations()) {
      if (new URL(registration.scope).pathname === "/") await registration.unregister();
    }
    const scope = __DOWNLOAD_PATH__;
    const registration = await navigator.serviceWorker.register("/sw.js", { scope });
    if (registration.active) await registration.update();
  } catch {}
}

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
