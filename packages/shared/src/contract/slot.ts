import type { KeySlot } from "../protocol";
import { fromBase64Url, toBase64Url } from "../protocol";

import type { KeySlotWire } from "./schemas";

/** Encodes a key slot for the wire: bytes become base64url text. */
export function slotToWire<S extends KeySlot>(slot: S): Extract<KeySlotWire, { kind: S["kind"] }>;
export function slotToWire(slot: KeySlot): KeySlotWire {
  const wrappedKey = toBase64Url(slot.wrappedKey);
  switch (slot.kind) {
    case "password":
      return {
        kind: "password",
        kdf: { ...slot.kdf, salt: toBase64Url(slot.kdf.salt) },
        verifier: toBase64Url(slot.verifier),
        wrappedKey,
      };
    case "link":
      return { kind: "link", verifier: toBase64Url(slot.verifier), wrappedKey };
    case "open":
      return { kind: "open", secret: toBase64Url(slot.secret), wrappedKey };
  }
}

export function slotFromWire(wire: KeySlotWire): KeySlot {
  const wrappedKey = fromBase64Url(wire.wrappedKey);
  switch (wire.kind) {
    case "password":
      return {
        kind: "password",
        kdf: { ...wire.kdf, salt: fromBase64Url(wire.kdf.salt) },
        verifier: fromBase64Url(wire.verifier),
        wrappedKey,
      };
    case "link":
      return { kind: "link", verifier: fromBase64Url(wire.verifier), wrappedKey };
    case "open":
      return { kind: "open", secret: fromBase64Url(wire.secret), wrappedKey };
  }
}
