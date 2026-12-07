import type { Bytes } from "@onesend/shared/protocol";

import { TransferError } from "../transfer";
import { VIEW_ORIGIN } from "./origin";
import type { FromView, ToView, ViewTask } from "./protocol";
import { fromView, VIEW_READY } from "./protocol";

/** With no word from the page for this long, it is not coming. */
const READY_MS = 15_000;

/** How a frame may be shown that the viewer's page is loaded into: it runs script and no more. */
export const VIEW_SANDBOX = "allow-scripts allow-same-origin";

/** The PDF: only what of it the page asks for is read. */
export interface ViewFile {
  readonly size: number;
  /** The bytes asked for, in an array of their own: it is given away. */
  read(start: number, end: number, signal: AbortSignal): Promise<Bytes>;
}

export interface ViewEvents {
  /** The page is there, and has been given its task. */
  onReady?: () => void;
  onSaid: (said: Exclude<FromView, { type: "read" }>) => void;
  /** A part of the PDF could not be read, or the page did not come. */
  onError: (error: unknown) => void;
}

/**
 * The app's end of the PDF viewer: gives the page in `frame` a PDF to show or
 * to draw a picture of, hands it the bytes it asks for, and passes on what it
 * says. Only a page of the viewer's origin, in that frame, is listened to.
 */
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
