/**
 * What may be served as a sponsor's logo, as pure functions. A logo is served
 * from this origin, beside pages that hold keys, so only plain raster images
 * of a known format pass: never SVG or HTML, which are documents that can
 * carry script.
 */

export const LOGO_TYPES = ["image/png", "image/jpeg", "image/webp", "image/avif"] as const;
export type LogoType = (typeof LOGO_TYPES)[number];

/** The largest logo, in bytes. The same limit is a CHECK in the schema. */
export const MAX_LOGO_BYTES = 100 * 1024;

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));

/** The format the bytes are in, read from their signature. Null for anything else. */
export function sniffLogoType(bytes: Uint8Array): LogoType | null {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, ascii("RIFF")) && startsWith(bytes, ascii("WEBP"), 8)) return "image/webp";
  if (
    startsWith(bytes, ascii("ftyp"), 4) &&
    (startsWith(bytes, ascii("avif"), 8) || startsWith(bytes, ascii("avis"), 8))
  ) {
    return "image/avif";
  }
  return null;
}

/**
 * Whether stored bytes may be served under their stored type: not too large,
 * and really in that format. The row was checked when it was written; this
 * holds even for a row someone wrote by hand.
 */
export function isServableLogo(bytes: Uint8Array, storedType: string): storedType is LogoType {
  return bytes.length > 0 && bytes.length <= MAX_LOGO_BYTES && sniffLogoType(bytes) === storedType;
}
