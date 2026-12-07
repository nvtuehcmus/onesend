/**
 * Messages between a page and the service worker for one streamed download.
 * The page decrypts; the worker only relays bytes into a download the browser
 * writes to disk as it arrives.
 */

/** Page → worker, on the worker's global scope, with a MessagePort transferred. */
export interface RegisterDownload {
  type: "download";
  /** Names the download; the page then opens `/dl/<id>` to start it. */
  id: string;
  /** File name to save under. Already sanitised by the page. */
  name: string;
  /** Plaintext size in bytes, so the browser can show progress. */
  size: number;
}

/** Page → worker, on the port. */
export type PageMessage =
  { type: "chunk"; bytes: ArrayBuffer } | { type: "end" } | { type: "abort" };

/** Worker → page, on the port. */
export type WorkerMessage =
  /** The download is known; the page may open its URL. */
  | { type: "registered" }
  /** The browser is ready for one more chunk. */
  | { type: "pull" }
  /** The person cancelled the download in the browser. */
  | { type: "cancel" };

/**
 * Worker → every page of the app, each with a MessagePort: the player wants
 * bytes of the file it plays. The page that shows that file answers on the
 * port; the others keep quiet.
 */
export interface MediaRequest {
  type: "media";
  /** Names the file being shown; made by the page that shows it. */
  token: string;
  /** The first byte asked for. */
  start: number;
  /** The last one, included; null for the end of the file. */
  end: number | null;
}

/** Page → worker, on that port. */
export type MediaAnswer =
  /** This page shows that file; the bytes follow. */
  | { type: "mine" }
  /** Bytes from `start` on, possibly fewer than asked for: the player asks again for the rest. */
  | { type: "part"; start: number; bytes: ArrayBuffer; size: number; mime: string }
  /** The file ends before the first byte asked for. */
  | { type: "outside"; size: number }
  | { type: "failed" };

/** Worker → page, on that port: the player no longer wants them. */
export interface MediaCancel {
  type: "cancel";
}
