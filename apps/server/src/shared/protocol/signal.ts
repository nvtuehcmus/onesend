import type { Bytes } from "./bytes";
import { concat, fromUtf8, randomBytes, utf8 } from "./bytes";
import {
  Label,
  MAX_SEALED_SIGNAL_BYTES,
  NONCE_BYTES,
  PEER_ID_BYTES,
  PROTOCOL_VERSION,
  TAG_BYTES,
} from "./constants";
import { ProtocolError } from "./errors";

function signalAad(from: Bytes, to: Bytes): Bytes {
  return concat(utf8(Label.signal), Uint8Array.of(PROTOCOL_VERSION), from, to);
}

function checkPeers(from: Bytes, to: Bytes): void {
  if (from.length !== PEER_ID_BYTES || to.length !== PEER_ID_BYTES) {
    throw new ProtocolError("bad_argument", "peer id has the wrong length");
  }
}

export async function sealSignal(
  signalKey: CryptoKey,
  from: Bytes,
  to: Bytes,
  value: unknown,
): Promise<Bytes> {
  checkPeers(from, to);
  const nonce = randomBytes(NONCE_BYTES);
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: signalAad(from, to), tagLength: TAG_BYTES * 8 },
    signalKey,
    utf8(JSON.stringify(value)),
  );
  const out = concat(Uint8Array.of(PROTOCOL_VERSION), nonce, new Uint8Array(sealed));
  if (out.length > MAX_SEALED_SIGNAL_BYTES) {
    throw new ProtocolError("bad_argument", "signalling message is too large");
  }
  return out;
}

export async function openSignal(
  signalKey: CryptoKey,
  from: Bytes,
  to: Bytes,
  sealed: Bytes,
): Promise<unknown> {
  checkPeers(from, to);
  if (sealed.length < 1 + NONCE_BYTES + TAG_BYTES || sealed.length > MAX_SEALED_SIGNAL_BYTES) {
    throw new ProtocolError("bad_format", "signalling message has an impossible length");
  }
  if (sealed[0] !== PROTOCOL_VERSION) {
    throw new ProtocolError("unsupported_version", "unknown signalling format version");
  }
  let plain: Bytes;
  try {
    plain = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: sealed.subarray(1, 1 + NONCE_BYTES),
          additionalData: signalAad(from, to),
          tagLength: TAG_BYTES * 8,
        },
        signalKey,
        sealed.subarray(1 + NONCE_BYTES),
      ),
    );
  } catch {
    throw new ProtocolError("authentication_failed", "signalling message failed authentication");
  }
  try {
    return JSON.parse(fromUtf8(plain)) as unknown;
  } catch {
    throw new ProtocolError("bad_format", "signalling message is not valid JSON");
  }
}
