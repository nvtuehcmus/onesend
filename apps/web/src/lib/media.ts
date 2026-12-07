import type { Bytes } from "@onesend/shared/protocol";

import type { MediaAnswer, MediaCancel, MediaRequest } from "../sw/protocol";
import { downloadWorker } from "./sinks";

/** What a player plays: bytes read as they are needed. */
export interface PlayedFile {
  readonly size: number;
  read(start: number, end: number, signal?: AbortSignal): Promise<Bytes>;
}

/** The most bytes handed over at once. The player asks for what follows. */
const PART_BYTES = 2 * 1024 * 1024;

/**
 * Lets a frame of this page play a file, through the download worker, which
 * asks here for every part. Null when there is no worker to do it. `stop`
 * once the frame is gone. A part that cannot be read is told to `onError`:
 * the player itself only learns that it did not come.
 */
export async function serveMedia(
  file: PlayedFile,
  mime: string,
  onError: (error: unknown) => void,
): Promise<{ frame: string; stop: () => void } | null> {
  if (!(await downloadWorker())) return null;
  const token = crypto.randomUUID();
  const reads = new Set<AbortController>();

  const answer = (event: MessageEvent) => {
    const request = event.data as MediaRequest | undefined;
    const port = event.ports[0];
    if (request?.type !== "media" || request.token !== token || !port) return;
    const send = (message: MediaAnswer, transfer: Transferable[] = []) =>
      port.postMessage(message, transfer);
    const controller = new AbortController();
    port.onmessage = (message) => {
      if ((message.data as MediaCancel).type === "cancel") controller.abort();
    };
    send({ type: "mine" });
    const { start } = request;
    if (start >= file.size) {
      send({ type: "outside", size: file.size });
      return;
    }
    let end = Math.min(file.size, start + PART_BYTES);
    if (request.end !== null) end = Math.min(end, request.end + 1);
    reads.add(controller);
    file
      .read(start, end, controller.signal)
      .then(
        (bytes) => {
          const { buffer } = bytes;
          send({ type: "part", start, bytes: buffer, size: file.size, mime }, [buffer]);
        },
        (error: unknown) => {
          send({ type: "failed" });
          if (!controller.signal.aborted) onError(error);
        },
      )
      .finally(() => reads.delete(controller));
  };

  const { serviceWorker } = navigator;
  serviceWorker.addEventListener("message", answer);
  serviceWorker.startMessages();
  return {
    frame: `${__DOWNLOAD_PATH__}play/${token}`,
    stop: () => {
      serviceWorker.removeEventListener("message", answer);
      for (const controller of reads) controller.abort();
    },
  };
}
