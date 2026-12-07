import type { Bytes } from "./bytes";
import { concat, randomBytes, utf8 } from "./bytes";
import {
  Label,
  MAX_SEALED_NOTE_BYTES,
  NONCE_BYTES,
  NOTE_PAD_BLOCK,
  PROTOCOL_VERSION,
  TAG_BYTES,
} from "./constants";
import { ProtocolError } from "./errors";
import { pad, unpad } from "./padding";

/**
 * Sealed messages of a shared note (docs/PROTOCOL.md, section 11). A note is
 * a text every device of the session can edit; each edit travels as an update
 * that is sealed here before it leaves the device, so the server stores and
 * relays edits it cannot read. What the payload means (a Yjs update or state
 * vector) is the note engine's business; this module only seals bytes.
 */

/** Where a note lives: stored on the server, or only on devices of the local network. */
export type NoteRoute = "server" | "lan";

/**
 * What a sealed note message carries: an update (an edit, or a snapshot that
 * merges many), or a state vector, with which a device asks another for the
 * updates it is missing.
 */
export type NotePart = "update" | "state";

const ROUTE_BYTE: Record<NoteRoute, number> = { server: 1, lan: 2 };
const PART_BYTE: Record<NotePart, number> = { update: 1, state: 2 };

/** AAD of a note message: label ‖ version ‖ route ‖ part. */
function noteAad(route: NoteRoute, part: NotePart): Bytes {
  return concat(
    utf8(Label.note),
    Uint8Array.of(PROTOCOL_VERSION, ROUTE_BYTE[route], PART_BYTE[part]),
  );
}

/** Seals with a caller-chosen nonce. Tests only: production code uses `sealNote`. */
export async function sealNoteWithNonce(
  noteKey: CryptoKey,
  route: NoteRoute,
  part: NotePart,
  payload: Uint8Array,
  nonce: Bytes,
): Promise<Bytes> {
  if (nonce.length !== NONCE_BYTES) throw new ProtocolError("bad_argument", "bad nonce length");
  const padded = pad(payload, NOTE_PAD_BLOCK);
  if (1 + NONCE_BYTES + padded.length + TAG_BYTES > MAX_SEALED_NOTE_BYTES) {
    throw new ProtocolError("bad_argument", "the note message is too large");
  }
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: nonce, additionalData: noteAad(route, part), tagLength: TAG_BYTES * 8 },
    noteKey,
    padded,
  );
  return concat(Uint8Array.of(PROTOCOL_VERSION), nonce, new Uint8Array(sealed));
}

/** Seals a note message as `version ‖ nonce ‖ AES-256-GCM(padded payload) ‖ tag`. */
export async function sealNote(
  noteKey: CryptoKey,
  route: NoteRoute,
  part: NotePart,
  payload: Uint8Array,
): Promise<Bytes> {
  return sealNoteWithNonce(noteKey, route, part, payload, randomBytes(NONCE_BYTES));
}

/**
 * Opens a note message. Fails with `authentication_failed` when the key is
 * wrong, the bytes were changed, or the message belongs to the other route or
 * is the other part.
 */
export async function openNote(
  noteKey: CryptoKey,
  route: NoteRoute,
  part: NotePart,
  sealed: Bytes,
): Promise<Uint8Array> {
  const minimum = 1 + NONCE_BYTES + NOTE_PAD_BLOCK + TAG_BYTES;
  if (sealed.length < minimum || sealed.length > MAX_SEALED_NOTE_BYTES) {
    throw new ProtocolError("bad_format", "the note message has an impossible length");
  }
  if (sealed[0] !== PROTOCOL_VERSION) {
    throw new ProtocolError("unsupported_version", "unknown note message version");
  }
  let padded: Uint8Array;
  try {
    padded = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: sealed.subarray(1, 1 + NONCE_BYTES),
          additionalData: noteAad(route, part),
          tagLength: TAG_BYTES * 8,
        },
        noteKey,
        sealed.subarray(1 + NONCE_BYTES),
      ),
    );
  } catch {
    throw new ProtocolError("authentication_failed", "the note message failed authentication");
  }
  return unpad(padded, "note message");
}
