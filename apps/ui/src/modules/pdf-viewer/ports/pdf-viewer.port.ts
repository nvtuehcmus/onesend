export const VIEW_READY = "onesend-view-ready";

export interface ViewTask {
  type: "onesend-view";
  task: "show" | "picture";
  size: number;
  words: ViewWords;
}

export interface ViewWords {
  password: string;
  wrongPassword: string;
  open: string;
}

export type ToView =
  { type: "bytes"; start: number; bytes: ArrayBuffer } | { type: "zoom"; zoom: number };

export type FromView =
  | { type: "read"; start: number; end: number }
  | { type: "asking" }
  | { type: "opened"; pages: number }
  | { type: "at"; page: number }
  | { type: "zoom"; zoom: number }
  | { type: "leave" }
  | { type: "unshowable" }
  | { type: "picture"; jpeg: ArrayBuffer };

export const PDF_ZOOM = { min: 0.5, max: 4 } as const;

export function pdfZoom(zoom: number): number {
  return Math.min(PDF_ZOOM.max, Math.max(PDF_ZOOM.min, zoom));
}

function whole(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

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
