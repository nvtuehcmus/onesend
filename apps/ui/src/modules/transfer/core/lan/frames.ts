import { z } from "@onesend/server/contract";
import type { NotePart } from "@onesend/server/protocol";
import {
  FILE_ID_BYTES,
  fromHex,
  join,
  MAX_SEALED_META_BYTES,
  MAX_SEALED_NOTE_BYTES,
  toHex,
  u32be,
} from "@onesend/server/protocol";

const HexId = z.string().regex(new RegExp(`^[0-9a-f]{${FILE_ID_BYTES * 2}}$`));
const SealedRecord = z
  .string()
  .min(1)
  .max(Math.ceil((MAX_SEALED_META_BYTES * 4) / 3))
  .regex(/^[A-Za-z0-9_-]*$/);

export const LanControl = z.discriminatedUnion("t", [
  z.object({ t: z.literal("hello"), label: z.string().min(1).max(80) }),
  z.object({ t: z.literal("item"), id: HexId, record: SealedRecord, file: HexId.optional() }),
  z.object({ t: z.literal("pull"), id: HexId }),
  z.object({ t: z.literal("ack"), id: HexId, index: z.number().int().min(0) }),
  z.object({ t: z.literal("cancel"), id: HexId }),
  z.object({ t: z.literal("done"), id: HexId }),
]);
export type LanControl = z.infer<typeof LanControl>;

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

export class ChunkAssembler {
  private current: { id: string; index: number; parts: Uint8Array[]; length: number } | null = null;

  constructor(private readonly maxSealedBytes: (id: string) => number | null) {}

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
    return { id: current.id, index: current.index, sealed: join(current.parts) };
  }

  drop(id: string): void {
    if (this.current?.id === id) this.current = null;
  }
}

const NOTE_HEADER_BYTES = 3;
const PART_BYTE: Record<NotePart, number> = { update: 1, state: 2 };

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

export function parseNoteFrame(frame: Uint8Array): NoteFragment | null {
  if (frame.length < NOTE_HEADER_BYTES || frame[0] !== FRAME_TYPE_NOTE) return null;
  let part: NotePart | null = null;
  if (frame[1] === 1) part = "update";
  else if (frame[1] === 2) part = "state";
  const flag = frame[2];
  if (!part || (flag !== 0 && flag !== 1)) return null;
  return { part, last: flag === 1, bytes: frame.subarray(NOTE_HEADER_BYTES) };
}

export class NoteAssembler {
  private current: { part: NotePart; parts: Uint8Array[]; length: number } | null = null;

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
    return { part: current.part, sealed: join(current.parts) };
  }
}
