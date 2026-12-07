import type { Bytes } from "./bytes";
import { concat, randomBytes, utf8 } from "./bytes";
import {
  FILE_ID_BYTES,
  Label,
  MAX_SEALED_THUMB_BYTES,
  MAX_THUMB_BYTES,
  MIN_SEALED_THUMB_BYTES,
  NONCE_BYTES,
  PROTOCOL_VERSION,
  TAG_BYTES,
  THUMB_PAD_BLOCK,
} from "./constants";
import { ProtocolError } from "./errors";
import { pad, unpad } from "./padding";

/**
 * A file's sealed thumbnail (docs/PROTOCOL.md, section 7.1): a small JPEG that
 * the sender makes of an image, a video or a PDF, so that the others see what
 * a file is before they open it.
 */

/** How every JPEG begins. A thumbnail is nothing else, so no other decoder ever meets one. */
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

function isJpeg(data: Uint8Array): boolean {
  return JPEG_SIGNATURE.every((byte, index) => data[index] === byte);
}

/** AAD of a thumbnail: label ‖ version ‖ file id. One file's is never shown as another's. */
function thumbAad(fileId: Bytes): Bytes {
  return concat(utf8(Label.thumb), Uint8Array.of(PROTOCOL_VERSION), fileId);
}

/** Seals with a caller-chosen nonce. Tests only: production code uses `sealThumb`. */
export async function sealThumbWithNonce(
  thumbKey: CryptoKey,
  fileId: Bytes,
  jpeg: Uint8Array,
  nonce: Bytes,
): Promise<Bytes> {
  if (fileId.length !== FILE_ID_BYTES || nonce.length !== NONCE_BYTES) {
    throw new ProtocolError("bad_argument", "file id or nonce has the wrong length");
  }
  if (jpeg.length > MAX_THUMB_BYTES) {
    throw new ProtocolError("bad_argument", "the thumbnail is too large");
  }
  if (!isJpeg(jpeg)) throw new ProtocolError("bad_argument", "the thumbnail is not a JPEG");
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: thumbAad(fileId), tagLength: TAG_BYTES * 8 },
    thumbKey,
    pad(jpeg, THUMB_PAD_BLOCK),
  );
  return concat(Uint8Array.of(PROTOCOL_VERSION), nonce, new Uint8Array(sealed));
}

/** Seals a thumbnail as `version ‖ nonce ‖ AES-256-GCM(padded JPEG) ‖ tag`. */
export async function sealThumb(
  thumbKey: CryptoKey,
  fileId: Bytes,
  jpeg: Uint8Array,
): Promise<Bytes> {
  return sealThumbWithNonce(thumbKey, fileId, jpeg, randomBytes(NONCE_BYTES));
}

/**
 * Opens a thumbnail. What comes out begins like a JPEG and is as small as one
 * may be; another participant made it, so it is still shown only as a picture,
 * and only if it turns out no larger than `MAX_THUMB_PIXELS`.
 */
export async function openThumb(thumbKey: CryptoKey, fileId: Bytes, sealed: Bytes): Promise<Bytes> {
  if (fileId.length !== FILE_ID_BYTES) {
    throw new ProtocolError("bad_argument", "file id has the wrong length");
  }
  if (sealed.length < MIN_SEALED_THUMB_BYTES || sealed.length > MAX_SEALED_THUMB_BYTES) {
    throw new ProtocolError("bad_format", "the sealed thumbnail has an impossible length");
  }
  if (sealed[0] !== PROTOCOL_VERSION) {
    throw new ProtocolError("unsupported_version", "unknown thumbnail format version");
  }
  let padded: Bytes;
  try {
    padded = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: sealed.subarray(1, 1 + NONCE_BYTES),
          additionalData: thumbAad(fileId),
          tagLength: TAG_BYTES * 8,
        },
        thumbKey,
        sealed.subarray(1 + NONCE_BYTES),
      ),
    );
  } catch {
    throw new ProtocolError("authentication_failed", "the thumbnail failed authentication");
  }
  const jpeg = unpad(padded, "thumbnail");
  if (!isJpeg(jpeg)) throw new ProtocolError("bad_format", "the thumbnail is not a JPEG");
  return jpeg.slice();
}
