import type { Bytes } from "@onesend/server/protocol";

import { VIEW_ORIGIN } from "../../../config/origins";
import { TransferError } from "../../transfer";
import type { FromView, ToView, ViewTask } from "../ports/pdf-viewer.port";
import { fromView, VIEW_READY } from "../ports/pdf-viewer.port";

const READY_MS = 15_000;

export const VIEW_SANDBOX = "allow-scripts allow-same-origin";

export interface ViewFile {
  readonly size: number;
  read(start: number, end: number, signal: AbortSignal): Promise<Bytes>;
}

export interface ViewEvents {
  onReady?: () => void;
  onSaid: (said: Exclude<FromView, { type: "read" }>) => void;
  onError: (error: unknown) => void;
}

export function openView(
  frame: HTMLIFrameElement,
  file: ViewFile,
  task: Pick<ViewTask, "task" | "words">,
  events: ViewEvents,
): { send: (message: ToView) => void; close: () => void } {
  const controller = new AbortController();
  const { signal } = controller;
  let port: MessagePort | null = null;
  const late = setTimeout(() => {
    events.onError(new TransferError("network", "the PDF viewer's page did not load"));
  }, READY_MS);

  const hand = async (to: MessagePort, start: number, end: number) => {
    const { buffer } = await file.read(start, end, signal);
    if (signal.aborted) return;
    to.postMessage({ type: "bytes", start, bytes: buffer } satisfies ToView, [buffer]);
  };

  const hear = (from: MessagePort, data: unknown) => {
    const said = fromView(data, file.size);
    if (!said || signal.aborted) return;
    if (said.type !== "read") {
      events.onSaid(said);
      return;
    }
    hand(from, said.start, said.end).catch((error: unknown) => {
      if (!signal.aborted) events.onError(error);
    });
  };

  const onMessage = ({ origin, source, data }: MessageEvent<unknown>) => {
    const page = frame.contentWindow;
    if (!page || origin !== VIEW_ORIGIN || source !== page || data !== VIEW_READY) return;
    clearTimeout(late);
    port?.close();
    const { port1, port2 } = new MessageChannel();
    port = port1;
    port1.onmessage = (event: MessageEvent<unknown>) => hear(port1, event.data);
    const full: ViewTask = { type: "onesend-view", ...task, size: file.size };
    page.postMessage(full, VIEW_ORIGIN, [port2]);
    events.onReady?.();
  };
  window.addEventListener("message", onMessage);

  return {
    send: (message) => port?.postMessage(message),
    close: () => {
      controller.abort();
      clearTimeout(late);
      window.removeEventListener("message", onMessage);
      port?.close();
    },
  };
}
