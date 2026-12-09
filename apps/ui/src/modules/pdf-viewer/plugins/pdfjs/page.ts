import "../../../../shared/fonts.css";
import "./page.css";

import { MAX_THUMB_PIXELS } from "@onesend/server/protocol";
import type { PDFPageProxy } from "pdfjs-dist";
import {
  GlobalWorkerOptions,
  PasswordResponses,
  PDFDataRangeTransport,
  VerbosityLevel,
  getDocument,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

import { smallJpeg } from "../../../../shared/lib/small-jpeg";
import type { FromView, ToView, ViewTask, ViewWords } from "../../ports/pdf-viewer.port";
import { VIEW_READY } from "../../ports/pdf-viewer.port";
import { Pages } from "./pdf-pages";

GlobalWorkerOptions.workerSrc = workerUrl;

const root = document.getElementById("view")!;
const appOrigin =
  document.querySelector<HTMLMetaElement>('meta[name="onesend-app-origin"]')?.content ?? "";

class AppFile extends PDFDataRangeTransport {
  constructor(
    size: number,
    private readonly tell: (message: FromView) => void,
  ) {
    super(size, null);
  }

  override requestDataRange(start: number, end: number): void {
    this.tell({ type: "read", start, end });
  }
}

function askPassword(words: ViewWords, wrong: boolean): Promise<string> {
  return new Promise((resolve) => {
    const slip = document.createElement("div");
    slip.className = "ask";
    const label = document.createElement("label");
    label.textContent = words.password;
    label.htmlFor = "password";
    const input = document.createElement("input");
    input.id = "password";
    input.type = "password";
    input.autocomplete = "off";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = words.open;
    slip.append(label, input);
    if (wrong) {
      const note = document.createElement("p");
      note.setAttribute("role", "alert");
      note.textContent = words.wrongPassword;
      slip.append(note);
    }
    slip.append(button);
    const answer = () => {
      slip.remove();
      resolve(input.value);
    };
    button.addEventListener("click", answer);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") answer();
    });
    root.replaceChildren(slip);
    input.focus();
  });
}

async function pictureOf(page: PDFPageProxy): Promise<ArrayBuffer | null> {
  const own = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: MAX_THUMB_PIXELS / Math.max(own.width, own.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.min(MAX_THUMB_PIXELS, Math.round(viewport.width)));
  canvas.height = Math.max(1, Math.min(MAX_THUMB_PIXELS, Math.round(viewport.height)));
  await page.render({ canvas, viewport, intent: "print" }).promise;
  return smallJpeg(canvas);
}

async function run({ task, size, words }: ViewTask, port: MessagePort): Promise<void> {
  const tell = (message: FromView, transfer: Transferable[] = []) =>
    port.postMessage(message, transfer);
  const file = new AppFile(size, tell);
  const loading = getDocument({
    range: file,
    disableAutoFetch: true,
    disableStream: true,
    cMapUrl: `${__PDF_FILES__}cmaps/`,
    standardFontDataUrl: `${__PDF_FILES__}standard_fonts/`,
    iccUrl: `${__PDF_FILES__}iccs/`,
    wasmUrl: `${__PDF_FILES__}wasm/`,
    verbosity: VerbosityLevel.ERRORS,
  });
  loading.onPassword = (answer: (password: string) => void, reason: number) => {
    if (task === "picture") tell({ type: "unshowable" });
    else {
      tell({ type: "asking" });
      void askPassword(words, reason === PasswordResponses.INCORRECT_PASSWORD).then(answer);
    }
  };

  let pages: Pages | null = null;
  port.onmessage = ({ data }: MessageEvent<ToView>) => {
    if (data.type === "bytes") file.onDataRange(data.start, new Uint8Array(data.bytes));
    else pages?.setZoom(data.zoom);
  };

  const pdf = await loading.promise;
  const first = await pdf.getPage(1);
  if (task === "picture") {
    const jpeg = await pictureOf(first);
    if (jpeg) tell({ type: "picture", jpeg }, [jpeg]);
    else tell({ type: "unshowable" });
    return;
  }

  tell({ type: "opened", pages: pdf.numPages });
  pages = new Pages(root, pdf, first, {
    onAt: (page) => tell({ type: "at", page }),
    onZoom: (zoom) => tell({ type: "zoom", zoom }),
  });
}

window.addEventListener("message", ({ origin, source, data, ports }: MessageEvent<ViewTask>) => {
  const [port] = ports;
  if (origin !== appOrigin || source !== window.parent || !port) return;
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") port.postMessage({ type: "leave" } satisfies FromView);
  });
  run(data, port).catch(() => port.postMessage({ type: "unshowable" } satisfies FromView));
});
if (appOrigin && window.parent !== window) window.parent.postMessage(VIEW_READY, appOrigin);
