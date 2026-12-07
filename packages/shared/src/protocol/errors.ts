/** Why a protocol operation refused its input. Stable strings: callers switch on them. */
export type ProtocolErrorCode =
  /** The bytes or text do not have the shape the protocol defines. */
  | "bad_format"
  /** The data names a protocol version or codec this implementation does not know. */
  | "unsupported_version"
  /** Decryption failed: wrong key, wrong position, or modified data. */
  | "authentication_failed"
  /** Key-derivation parameters fall outside the range a client may accept. */
  | "kdf_rejected"
  /** A caller passed a value the function cannot work with. */
  | "bad_argument";

export class ProtocolError extends Error {
  readonly code: ProtocolErrorCode;

  constructor(code: ProtocolErrorCode, message: string) {
    super(message);
    this.name = "ProtocolError";
    this.code = code;
  }
}
