import type { NotePart } from "@onesend/shared/protocol";
import {
  FILE_ID_BYTES,
  fromHex,
  MAX_SEALED_META_BYTES,
  MAX_SEALED_NOTE_BYTES,
  toHex,
  u32be,
} from "@onesend/shared/protocol";
import { z } from "@onesend/shared/contract";

/**
 * What two devices say to each other over a local-network connection
 * (docs/PROTOCOL.md, section 10). The connection is DTLS, authenticated by the
 * sealed signalling messages, and what travels on it is sealed again exactly
 * as it would be for the server: file records, chunks, note messages.
 *
 * Control messages are JSON in text frames. Chunks and note messages travel
 * in binary frames, cut into fragments a data channel can carry:
 *
 *   chunk frame = 0x01 ‖ item id(16) ‖ u32be(index) ‖ last(1) ‖ fragment
 *   note frame  = 0x02 ‖ part(1) ‖ last(1) ‖ fragment       part: 0x01 update, 0x02 state
 *
 * `last` is 0x01 on the final fragment of a sealed chunk or message. The
 * channel is ordered and reliable, so fragments arrive in order.
 */

const HexId = z.string().regex(new RegExp(`^[0-9a-f]{${FILE_ID_BYTES * 2}}$`));
const SealedRecord = z
  .string()
  .min(1)
  .max(Math.ceil((MAX_SEALED_META_BYTES * 4) / 3))
  .regex(/^[A-Za-z0-9_-]*$/);

export const LanControl = z.discriminatedUnion("t", [
  /** First message on a connection: how the device calls itself, such as "Chrome · macOS". */
  z.object({ t: z.literal("hello"), label: z.string().min(1).max(80) }),
  /**
   * A file the sender makes available. Its chunks follow when the receiver
   * asks for them. `file` names the stored file this is a copy of: a device
   * on the same network takes it from here instead of from the server.
   */
  z.object({ t: z.literal("item"), id: HexId, record: SealedRecord, file: HexId.optional() }),
  /** The receiver asks for a file's chunks. */
  z.object({ t: z.literal("pull"), id: HexId }),
  /**
   * The receiver has written chunk `index`. The sender keeps only a few chunks
   * ahead of the last one acknowledged, so a slow disk slows the sender down
   * instead of filling the receiver's memory.
   */
  z.object({ t: z.literal("ack"), id: HexId, index: z.number().int().min(0) }),
  /**
   * Either side stops a transfer. The sender also uses it to take an item
   * back, and the receiver to turn one down.
   */
  z.object({ t: z.literal("cancel"), id: HexId }),
  /** The receiver has every chunk of a file. */
  z.object({ t: z.literal("done"), id: HexId }),
]);
export type LanControl = z.infer<typeof LanControl>;

/** Reads a control message. Null for anything that is not one. */
export function parseControl(text: string): LanControl | null {
  try {
    const parsed = LanControl.safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data;
    return null;
  } catch {
    return null;
  }
}

export const FRAME_TYPE_CHUNK = 0x01;
export const FRAME_TYPE_NOTE = 0x02;
const HEADER_BYTES = 1 + FILE_ID_BYTES + 4 + 1;

/** Binary frames for one sealed chunk, each at most `maxFrameBytes` long. */
export function chunkFrames(
  id: string,
  index: number,
  sealed: Uint8Array,
  maxFrameBytes: number,
): Uint8Array[] {
  const room = maxFrameBytes - HEADER_BYTES;
  if (room < 1) throw new RangeError("frames must be larger than their header");
  const idBytes = fromHex(id);
  const frames: Uint8Array[] = [];
  let offset = 0;
  do {
    const end = Math.min(sealed.length, offset + room);
    const frame = new Uint8Array(HEADER_BYTES + (end - offset));
    frame[0] = FRAME_TYPE_CHUNK;
    frame.set(idBytes, 1);
    frame.set(u32be(index), 1 + FILE_ID_BYTES);
    if (end === sealed.length) frame[HEADER_BYTES - 1] = 1;
    else frame[HEADER_BYTES - 1] = 0;
    frame.set(sealed.subarray(offset, end), HEADER_BYTES);
    frames.push(frame);
    offset = end;
  } while (offset < sealed.length);
  return frames;
}

export interface ChunkFragment {
  id: string;
  index: number;
  last: boolean;
  bytes: Uint8Array;
}

/** Reads a binary frame. Null for anything that is not a chunk fragment. */
export function parseChunkFrame(frame: Uint8Array): ChunkFragment | null {
  if (frame.length < HEADER_BYTES || frame[0] !== FRAME_TYPE_CHUNK) return null;
  const flag = frame[HEADER_BYTES - 1];
  if (flag !== 0 && flag !== 1) return null;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  return {
    id: toHex(frame.subarray(1, 1 + FILE_ID_BYTES)),
    index: view.getUint32(1 + FILE_ID_BYTES),
    last: flag === 1,
    bytes: frame.subarray(HEADER_BYTES),
  };
}

/**
 * Puts the fragments of sealed chunks back together. A chunk may not grow
 * past `maxSealedBytes`, so a peer cannot make the receiver buffer without
 * end, and fragments must continue the chunk that is being assembled.
 */
export class ChunkAssembler {
  private current: { id: string; index: number; parts: Uint8Array[]; length: number } | null = null;

  constructor(private readonly maxSealedBytes: (id: string) => number | null) {}

  /** The whole sealed chunk once its last fragment arrives, otherwise null. Throws on a broken sequence. */
  push(
    fragment: ChunkFragment,
  ): { id: string; index: number; sealed: Uint8Array<ArrayBuffer> } | null {
    const limit = this.maxSealedBytes(fragment.id);
    if (limit === null) throw new Error("a chunk arrived for an item that is not expected");
    if (
      this.current &&
      (this.current.id !== fragment.id || this.current.index !== fragment.index)
    ) {
      throw new Error("a chunk started before the previous one ended");
    }
    const current = this.current ?? {
      id: fragment.id,
      index: fragment.index,
      parts: [],
      length: 0,
    };
    current.parts.push(fragment.bytes.slice());
    current.length += fragment.bytes.length;
    if (current.length > limit) throw new Error("a chunk is larger than its item allows");
    if (!fragment.last) {
      this.current = current;
      return null;
    }
    this.current = null;
    const sealed = new Uint8Array(current.length);
    let offset = 0;
    for (const part of current.parts) {
      sealed.set(part, offset);
      offset += part.length;
    }
    return { id: current.id, index: current.index, sealed };
  }

  /** Forgets a chunk being assembled for an item that was cancelled. */
  drop(id: string): void {
    if (this.current?.id === id) this.current = null;
  }
}

// ── Note messages ───────────────────────────────────────────────────────────

const NOTE_HEADER_BYTES = 3;
const PART_BYTE: Record<NotePart, number> = { update: 1, state: 2 };

/** Binary frames for one sealed note message, each at most `maxFrameBytes` long. */
export function noteFrames(
  part: NotePart,
  sealed: Uint8Array,
  maxFrameBytes: number,
): Uint8Array[] {
  const room = maxFrameBytes - NOTE_HEADER_BYTES;
  if (room < 1) throw new RangeError("frames must be larger than their header");
  const frames: Uint8Array[] = [];
  let offset = 0;
  do {
    const end = Math.min(sealed.length, offset + room);
    const frame = new Uint8Array(NOTE_HEADER_BYTES + (end - offset));
    frame[0] = FRAME_TYPE_NOTE;
    frame[1] = PART_BYTE[part];
    if (end === sealed.length) frame[2] = 1;
    else frame[2] = 0;
    frame.set(sealed.subarray(offset, end), NOTE_HEADER_BYTES);
    frames.push(frame);
    offset = end;
  } while (offset < sealed.length);
  return frames;
}

export interface NoteFragment {
  part: NotePart;
  last: boolean;
  bytes: Uint8Array;
}

/** Reads a binary frame. Null for anything that is not a fragment of a note message. */
export function parseNoteFrame(frame: Uint8Array): NoteFragment | null {
  if (frame.length < NOTE_HEADER_BYTES || frame[0] !== FRAME_TYPE_NOTE) return null;
  let part: NotePart | null = null;
  if (frame[1] === 1) part = "update";
  else if (frame[1] === 2) part = "state";
  const flag = frame[2];
  if (!part || (flag !== 0 && flag !== 1)) return null;
  return { part, last: flag === 1, bytes: frame.subarray(NOTE_HEADER_BYTES) };
}

/**
 * Puts the fragments of sealed note messages back together, one message at a
 * time, none larger than a sealed note message may be.
 */
export class NoteAssembler {
  private current: { part: NotePart; parts: Uint8Array[]; length: number } | null = null;

  /** The whole sealed message once its last fragment arrives, otherwise null. Throws on a broken sequence. */
  push(fragment: NoteFragment): { part: NotePart; sealed: Uint8Array<ArrayBuffer> } | null {
    if (this.current && this.current.part !== fragment.part) {
      throw new Error("a note message started before the previous one ended");
    }
    const current = this.current ?? { part: fragment.part, parts: [], length: 0 };
    current.parts.push(fragment.bytes.slice());
    current.length += fragment.bytes.length;
    if (current.length > MAX_SEALED_NOTE_BYTES) throw new Error("a note message is too large");
    if (!fragment.last) {
      this.current = current;
      return null;
    }
    this.current = null;
    const sealed = new Uint8Array(current.length);
    let offset = 0;
    for (const part of current.parts) {
      sealed.set(part, offset);
      offset += part.length;
    }
    return { part: current.part, sealed };
  }
}
