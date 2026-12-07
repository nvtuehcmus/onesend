/**
 * The PDF viewer's page. It is served from an origin of its own (apps/view)
 * and shown by the app in a frame. pdf.js runs here and nowhere on the app's
 * origin: whatever a PDF makes it do, it can reach neither the app's page nor
 * anything the app stores. It holds no key and talks to no API. It asks the
 * app for the parts of the PDF it needs, and the app hands them over opened.
 *
 * Its one setting, the app's origin, arrives in a meta tag the view Worker
 * fills in. See protocol.ts for what the two say to each other.
 */
import "../fonts.css";
import "./view.css";

import {
  GlobalWorkerOptions,
  PasswordResponses,
  PDFDataRangeTransport,
  VerbosityLevel,
  getDocument,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

import { Pages } from "./pages";
import { pictureOf } from "./picture";
import type { FromView, ToView, ViewTask, ViewWords } from "./protocol";
import { VIEW_READY } from "./protocol";

GlobalWorkerOptions.workerSrc = workerUrl;

const root = document.getElementById("view")!;
const appOrigin =
  document.querySelector<HTMLMetaElement>('meta[name="onesend-app-origin"]')?.content ?? "";

/** The PDF, read from the app in parts. */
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

/** Asks the reader for the PDF's password. */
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
    // Not a form: the frame's sandbox lets none be sent.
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

async function run({ task, size, words }: ViewTask, port: MessagePort): Promise<void> {
  const tell = (message: FromView, transfer: Transferable[] = []) =>
    port.postMessage(message, transfer);
  const file = new AppFile(size, tell);
  const loading = getDocument({
    range: file,
    // Only the parts that are drawn are read.
    disableAutoFetch: true,
    disableStream: true,
    cMapUrl: `${__PDF_FILES__}cmaps/`,
    standardFontDataUrl: `${__PDF_FILES__}standard_fonts/`,
    iccUrl: `${__PDF_FILES__}iccs/`,
    wasmUrl: `${__PDF_FILES__}wasm/`,
    verbosity: VerbosityLevel.ERRORS,
  });
  loading.onPassword = (answer: (password: string) => void, reason: number) => {
    // A small picture is not worth a question.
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
  // The app closes the viewer on Escape, but the key is pressed here while the pages have the focus.
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") port.postMessage({ type: "leave" } satisfies FromView);
  });
  run(data, port).catch(() => port.postMessage({ type: "unshowable" } satisfies FromView));
});
if (appOrigin && window.parent !== window) window.parent.postMessage(VIEW_READY, appOrigin);
