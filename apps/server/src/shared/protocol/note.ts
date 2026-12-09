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

export type NoteRoute = "server" | "lan";

export type NotePart = "update" | "state";

const ROUTE_BYTE: Record<NoteRoute, number> = { server: 1, lan: 2 };
const PART_BYTE: Record<NotePart, number> = { update: 1, state: 2 };

function noteAad(route: NoteRoute, part: NotePart): Bytes {
  return concat(
    utf8(Label.note),
    Uint8Array.of(PROTOCOL_VERSION, ROUTE_BYTE[route], PART_BYTE[part]),
  );
}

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

export async function sealNote(
  noteKey: CryptoKey,
  route: NoteRoute,
  part: NotePart,
  payload: Uint8Array,
): Promise<Bytes> {
  return sealNoteWithNonce(noteKey, route, part, payload, randomBytes(NONCE_BYTES));
}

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
