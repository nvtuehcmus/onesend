/**
 * What the app and the PDF viewer's page (view.ts) say to each other. The page
 * runs on an origin of its own, in a frame of the app. Once its script runs it
 * says so; the app answers with a task and a port, and the rest goes through
 * the port.
 *
 * The PDF is somebody else's, and a flaw in the library that draws it could
 * let it take the page over. So to the app the page is a stranger: it is given
 * the bytes of that one PDF and nothing else, and what it says is checked
 * (`fromView`) before it is believed.
 */

/** From the page, once it can be given a task. */
export const VIEW_READY = "onesend-view-ready";

/** To the page, with the port. */
export interface ViewTask {
  type: "onesend-view";
  /** Show the PDF to be read, or draw its first page as a small picture. */
  task: "show" | "picture";
  /** How many bytes the PDF has. The page asks for them through the port. */
  size: number;
  words: ViewWords;
}

/** What the page says to the person reading, in their language. */
export interface ViewWords {
  password: string;
  wrongPassword: string;
  open: string;
}

/** To the page, through the port. */
export type ToView =
  { type: "bytes"; start: number; bytes: ArrayBuffer } | { type: "zoom"; zoom: number };

/** To the app, through the port. */
export type FromView =
  /** Asks for the bytes from `start` up to `end`, not included. */
  | { type: "read"; start: number; end: number }
  /** The PDF has a password, and the page asks the reader for it. */
  | { type: "asking" }
  | { type: "opened"; pages: number }
  /** The page of the PDF in the middle of the window, from 1. */
  | { type: "at"; page: number }
  /** The reader enlarged it there. */
  | { type: "zoom"; zoom: number }
  /** The reader pressed Escape there. */
  | { type: "leave" }
  /** It is no PDF, or one the library cannot read. */
  | { type: "unshowable" }
  | { type: "picture"; jpeg: ArrayBuffer };

export const PDF_ZOOM = { min: 0.5, max: 4 } as const;

export function pdfZoom(zoom: number): number {
  return Math.min(PDF_ZOOM.max, Math.max(PDF_ZOOM.min, zoom));
}

function whole(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * What the page said, if it is something it may say about a PDF of `size`
 * bytes; otherwise null.
 */
export function fromView(data: unknown, size: number): FromView | null {
  if (typeof data !== "object" || data === null || !("type" in data)) return null;
  const said = data as Record<string, unknown>;
  switch (said.type) {
    case "read": {
      const { start, end } = said;
      if (!whole(start) || !whole(end) || start >= end || end > size) return null;
      return { type: "read", start, end };
    }
    case "opened":
      if (!whole(said.pages) || said.pages === 0) return null;
      return { type: "opened", pages: said.pages };
    case "at":
      if (!whole(said.page) || said.page === 0) return null;
      return { type: "at", page: said.page };
    case "zoom":
      if (typeof said.zoom !== "number" || !Number.isFinite(said.zoom)) return null;
      return { type: "zoom", zoom: pdfZoom(said.zoom) };
    case "picture":
      if (!(said.jpeg instanceof ArrayBuffer)) return null;
      return { type: "picture", jpeg: said.jpeg };
    case "asking":
    case "leave":
    case "unshowable":
      return { type: said.type };
    default:
      return null;
  }
}
