import { MAX_NOTE_TEXT_BYTES, utf8 } from "@onesend/server/protocol";
import * as Y from "yjs";

const LOCAL = Symbol("local");

class Remote {
  constructor(readonly source: string) {}
}

export type TextAnchor = Y.RelativePosition;

export interface TextEdit {
  index: number;
  remove: number;
  insert: string;
}

export function editBetween(before: string, after: string, caret?: number): TextEdit | null {
  if (before === after) return null;
  let start = 0;
  const shorter = Math.min(before.length, after.length);
  while (start < shorter && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (
    endBefore > start &&
    endAfter > start &&
    before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)
  ) {
    endBefore--;
    endAfter--;
  }
  if (caret !== undefined && endBefore === start) {
    while (
      endAfter > caret &&
      start > 0 &&
      after.charCodeAt(start - 1) === after.charCodeAt(endAfter - 1)
    ) {
      start--;
      endAfter--;
      endBefore--;
    }
  }
  if (
    start > 0 &&
    isLowSurrogate(after.charCodeAt(start)) &&
    isHighSurrogate(after.charCodeAt(start - 1))
  ) {
    start--;
  }
  if (
    endAfter < after.length &&
    isLowSurrogate(after.charCodeAt(endAfter)) &&
    isHighSurrogate(after.charCodeAt(endAfter - 1))
  ) {
    endAfter++;
    endBefore++;
  }
  return { index: start, remove: endBefore - start, insert: after.slice(start, endAfter) };
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

export function noteBytes(text: string): number {
  return utf8(text).length;
}

const MAX_WRITERS = 1024;

const MAX_REMOTE_TEXT_BYTES = 2 * MAX_NOTE_TEXT_BYTES;

const MAX_STATE_BYTES = 768 * 1024;

export class NoteUpdateRefused extends Error {
  constructor(reason: string) {
    super(`note update refused: ${reason}`);
    this.name = "NoteUpdateRefused";
  }
}

function refuse(reason: string): never {
  throw new NoteUpdateRefused(reason);
}

export class SharedText {
  private readonly doc = new Y.Doc();
  private readonly text = this.doc.getText("note");
  private readonly undo: Y.UndoManager;
  private readonly changeListeners = new Set<(local: boolean) => void>();
  private readonly updateListeners = new Set<(update: Uint8Array, source: string | null) => void>();
  private readonly beforeRemoteListeners = new Set<() => void>();
  private held: { update: Uint8Array; source: string }[] | null = null;

  constructor() {
    this.undo = new Y.UndoManager(this.text, { trackedOrigins: new Set([LOCAL]) });
    this.text.observe((_event, transaction) => {
      const local = transaction.origin === LOCAL;
      for (const listener of this.changeListeners) listener(local);
    });
    this.doc.on("update", (update: Uint8Array, origin: unknown) => {
      let source: string | null = null;
      if (origin instanceof Remote) source = origin.source;
      for (const listener of this.updateListeners) listener(update, source);
    });
  }

  value(): string {
    return this.text.toJSON();
  }

  edit(edit: TextEdit): void {
    this.doc.transact(() => {
      if (edit.remove > 0) this.text.delete(edit.index, edit.remove);
      if (edit.insert) this.text.insert(edit.index, edit.insert);
    }, LOCAL);
  }

  accepts(after: string): boolean {
    const bytes = noteBytes(after);
    return bytes <= MAX_NOTE_TEXT_BYTES || bytes <= noteBytes(this.value());
  }

  undoLast(): void {
    this.undo.undo();
  }

  redoLast(): void {
    this.undo.redo();
  }

  anchor(index: number): TextAnchor {
    return Y.createRelativePositionFromTypeIndex(this.text, index);
  }

  resolve(anchor: TextAnchor): number | null {
    return Y.createAbsolutePositionFromRelativePosition(anchor, this.doc)?.index ?? null;
  }

  apply(update: Uint8Array, source: string): void {
    this.check(update, this.held?.map((entry) => entry.update) ?? []);
    if (this.held) {
      this.held.push({ update, source });
      return;
    }
    for (const listener of this.beforeRemoteListeners) listener();
    Y.applyUpdate(this.doc, update, new Remote(source));
  }

  private check(update: Uint8Array, held: Uint8Array[]): void {
    const writers = new Set(Y.decodeStateVector(Y.encodeStateVector(this.doc)).keys());
    for (const bytes of [...held, update]) {
      for (const struct of Y.decodeUpdate(bytes).structs) {
        writers.add(struct.id.client);
        if (struct instanceof Y.GC || struct instanceof Y.Skip) continue;
        if (!(struct instanceof Y.Item)) refuse("unknown structure");
        const parent = struct.parent as unknown;
        const inNote =
          parent === "note" ||
          (parent === null && (struct.origin !== null || struct.rightOrigin !== null));
        if (!inNote || struct.parentSub !== null) refuse("not in the note's text");
        const content = struct.content;
        if (!(content instanceof Y.ContentString || content instanceof Y.ContentDeleted)) {
          refuse("not plain text");
        }
      }
    }
    if (writers.size > MAX_WRITERS) refuse("too many writers");

    const probe = new Y.Doc();
    try {
      Y.applyUpdate(probe, Y.encodeStateAsUpdate(this.doc));
      for (const bytes of held) Y.applyUpdate(probe, bytes);
      Y.applyUpdate(probe, update);
      if (probe.store.pendingStructs !== null || probe.store.pendingDs !== null) {
        refuse("depends on edits this copy does not have");
      }
      if (noteBytes(probe.getText("note").toJSON()) > MAX_REMOTE_TEXT_BYTES) refuse("too long");
      if (Y.encodeStateAsUpdate(probe).length > MAX_STATE_BYTES) refuse("too large to send");
    } finally {
      probe.destroy();
    }
  }

  hold(): void {
    this.held ??= [];
  }

  release(): void {
    const held = this.held;
    this.held = null;
    for (const { update, source } of held ?? []) {
      try {
        this.apply(update, source);
      } catch {}
    }
  }

  stateVector(): Uint8Array {
    return Y.encodeStateVector(this.doc);
  }

  missing(stateVector?: Uint8Array): Uint8Array {
    const own = Y.encodeStateAsUpdate(this.doc, stateVector);
    if (!this.held || this.held.length === 0) return own;
    return Y.mergeUpdates([own, ...this.held.map((entry) => entry.update)]);
  }

  onChange(listener: (local: boolean) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  onUpdate(listener: (update: Uint8Array, source: string | null) => void): () => void {
    this.updateListeners.add(listener);
    return () => this.updateListeners.delete(listener);
  }

  beforeRemote(listener: () => void): () => void {
    this.beforeRemoteListeners.add(listener);
    return () => this.beforeRemoteListeners.delete(listener);
  }

  destroy(): void {
    this.undo.destroy();
    this.doc.destroy();
  }
}

export function mergeUpdates(updates: Uint8Array[]): Uint8Array {
  if (updates.length === 1) return updates[0]!;
  return Y.mergeUpdates(updates);
}
