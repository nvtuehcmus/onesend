export interface RegisterDownload {
  type: "download";
  id: string;
  name: string;
  size: number;
}

export type PageMessage =
  { type: "chunk"; bytes: ArrayBuffer } | { type: "end" } | { type: "abort" };

export type WorkerMessage = { type: "registered" } | { type: "pull" } | { type: "cancel" };

export interface MediaRequest {
  type: "media";
  token: string;
  start: number;
  end: number | null;
}

export type MediaAnswer =
  | { type: "mine" }
  | { type: "part"; start: number; bytes: ArrayBuffer; size: number; mime: string }
  | { type: "outside"; size: number }
  | { type: "failed" };

export interface MediaCancel {
  type: "cancel";
}
