export type ProtocolErrorCode =
  "bad_format" | "unsupported_version" | "authentication_failed" | "kdf_rejected" | "bad_argument";

export class ProtocolError extends Error {
  readonly code: ProtocolErrorCode;

  constructor(code: ProtocolErrorCode, message: string) {
    super(message);
    this.name = "ProtocolError";
    this.code = code;
  }
}
