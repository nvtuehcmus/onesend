import type { ApiErrorCode } from "@onesend/shared/contract";

/** The API answered with an error. `code` is one of the contract's error codes. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode | "unknown";
  /** Seconds the server said to wait before trying again, or null when it did not say. */
  readonly retryAfter: number | null;

  constructor(status: number, code: ApiErrorCode | "unknown", retryAfter: number | null = null) {
    super(`the server answered ${status} ${code}`);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

/** Why a transfer stopped for a reason other than a server error code. */
export type TransferErrorCode =
  /** The transfer was cancelled through its abort signal. */
  | "aborted"
  /** The request could not reach the server, even after retries. */
  | "network"
  /** The server sent something that does not match the contract or the sealed metadata. */
  | "bad_response"
  /** A chunk needs a codec this browser cannot decode. */
  | "codec_unsupported"
  /** Decompression produced more or fewer bytes than the chunk must contain. */
  | "bad_length"
  /** The file was modified or removed while it was being read. */
  | "file_changed"
  /** The file picked to resume an upload is not the file whose upload it was. */
  | "not_same_file"
  /** The file picked to resume an upload cannot be compared with what was sent. */
  | "unverifiable"
  /** The browser did not let the page read a file it had a handle to. */
  | "read_denied"
  /** The other device on the local network is gone or refused. */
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
