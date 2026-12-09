import type { ApiErrorCode } from "@onesend/server/contract";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | "unknown";
  readonly retryAfter: number | null;

  constructor(status: number, code: ApiErrorCode | "unknown", retryAfter: number | null = null) {
    super(`the server answered ${status} ${code}`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export type TransferErrorCode =
  | "aborted"
  | "network"
  | "bad_response"
  | "codec_unsupported"
  | "bad_length"
  | "file_changed"
  | "not_same_file"
  | "unverifiable"
  | "read_denied"
  | "peer_gone";

export class TransferError extends Error {
  readonly code: TransferErrorCode;

  constructor(code: TransferErrorCode, message: string) {
    super(message);
    this.name = "TransferError";
    this.code = code;
  }
}

export function isAbort(error: unknown): boolean {
  return (
    (error instanceof TransferError && error.code === "aborted") ||
    (error instanceof DOMException && error.name === "AbortError")
  );
}
