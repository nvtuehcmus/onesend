import { MAX_NOTE_TEXT_BYTES, utf8 } from "@onesend/shared/protocol";
import * as Y from "yjs";

/**
 * The text of a shared note, as a CRDT (Yjs): every device holds a copy,
 * edits travel as updates, and any set of updates gives the same text on
 * every device whatever the order they arrive in. Concurrent edits merge
 * instead of overwriting each other.
 *
 * This class knows nothing about where updates go: the server note and the
 * local-network view carry them, sealed, and hand back what they receive.
 */

/** Edits typed on this device. */
const LOCAL = Symbol("local");

/** An update that came from elsewhere, and from where: "server" or a peer id. */
class Remote {
  constructor(readonly source: string) {}
}

/** A place in the text that keeps its meaning while others edit around it. */
export type TextAnchor = Y.RelativePosition;

/** One edit: `remove` characters at `index` replaced by `insert`. Indexes are UTF-16 units. */
export interface TextEdit {
  index: number;
  remove: number;
  insert: string;
}

/**
 * The single edit that turns `before` into `after`. The caret (where the
 * cursor is after the edit) settles where an ambiguous edit goes: typing "a"
 * inside "aa" could be an insertion at any of three places.
 */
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
  // A pure insertion that ends after the caret can slide left while the
  // character before it equals its last one; slide it until it ends there.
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
  // Never split a surrogate pair: widen the edit to whole characters.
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

/** UTF-8 bytes a text takes. */
export function noteBytes(text: string): number {
  return utf8(text).length;
}

/**
 * Distinct writers a note keeps track of. Each page that types in it is one,
 * so a real note stays far below this. Merging edits that many writers made
 * at one place takes time that grows with the square of their number, which
 * is why it is bounded.
 */
const MAX_WRITERS = 1024;

/**
 * Text a note may reach through edits from elsewhere. Typing here stops at
 * MAX_NOTE_TEXT_BYTES; edits made at the same time on two devices can add up
 * to more, and must still be taken, or the copies would differ.
 */
const MAX_REMOTE_TEXT_BYTES = 2 * MAX_NOTE_TEXT_BYTES;

/** The whole note's encoded state, so that it always fits in one sealed message (1 MiB). */
const MAX_STATE_BYTES = 768 * 1024;

/** An update from elsewhere that the note refuses to take. */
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
  /** Updates received while the text is held, applied on release. */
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

  /** Applies an edit typed on this device. */
  edit(edit: TextEdit): void {
    this.doc.transact(() => {
      if (edit.remove > 0) this.text.delete(edit.index, edit.remove);
      if (edit.insert) this.text.insert(edit.index, edit.insert);
    }, LOCAL);
  }

  /** Whether `after` may replace the current text: shrinking always may; growing only up to the limit. */
  accepts(after: string): boolean {
    const bytes = noteBytes(after);
    return bytes <= MAX_NOTE_TEXT_BYTES || bytes <= noteBytes(this.value());
  }

  /** Takes back this device's last edit. Edits from elsewhere are never undone. */
  undoLast(): void {
    this.undo.undo();
  }

  redoLast(): void {
    this.undo.redo();
  }

  anchor(index: number): TextAnchor {
    return Y.createRelativePositionFromTypeIndex(this.text, index);
  }

  /** Where an anchor is now. Null if the text it pointed into is gone from this copy. */
  resolve(anchor: TextAnchor): number | null {
    return Y.createAbsolutePositionFromRelativePosition(anchor, this.doc)?.index ?? null;
  }

  /**
   * Applies an update from elsewhere. Throws when the update is malformed or
   * refused (see `check`); the text is then unchanged. While the text is held,
   * the update waits.
   */
  apply(update: Uint8Array, source: string): void {
    this.check(update, this.held?.map((entry) => entry.update) ?? []);
    if (this.held) {
      this.held.push({ update, source });
      return;
    }
    for (const listener of this.beforeRemoteListeners) listener();
    Y.applyUpdate(this.doc, update, new Remote(source));
  }

  /**
   * Refuses an update another participant could have crafted to harm the note
   * for everyone: content other than plain text in this note, more writers
   * than a note ever has, edits that depend on edits this copy does not have
   * (they would wait, unseen, and be passed on forever), or a note too long
   * to type in or to send whole. The update is tried on a copy first (after
   * the updates still held, which it may follow), so a refused one changes
   * nothing here.
   */
  private check(update: Uint8Array, held: Uint8Array[]): void {
    const writers = new Set(Y.decodeStateVector(Y.encodeStateVector(this.doc)).keys());
    for (const bytes of [...held, update]) {
      for (const struct of Y.decodeUpdate(bytes).structs) {
        writers.add(struct.id.client);
        if (struct instanceof Y.GC || struct instanceof Y.Skip) continue;
        if (!(struct instanceof Y.Item)) refuse("unknown structure");
        // An item names its parent (in a decoded update, a root type by its
        // name), or follows a neighbour whose parent it shares.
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

  /**
   * Keeps updates from elsewhere out of the text until `release`. An input
   * method composing a word (Vietnamese Telex, for example) must not see the
   * text change under it.
   */
  hold(): void {
    this.held ??= [];
  }

  release(): void {
    const held = this.held;
    this.held = null;
    for (const { update, source } of held ?? []) {
      try {
        this.apply(update, source);
      } catch {
        // Checked when it arrived and again now: if it no longer passes, it is dropped.
      }
    }
  }

  /** This copy's state vector: what a device sends to learn what it is missing. */
  stateVector(): Uint8Array {
    return Y.encodeStateVector(this.doc);
  }

  /** Everything this copy has that a copy with `stateVector` lacks; everything without one. */
  missing(stateVector?: Uint8Array): Uint8Array {
    const own = Y.encodeStateAsUpdate(this.doc, stateVector);
    if (!this.held || this.held.length === 0) return own;
    return Y.mergeUpdates([own, ...this.held.map((entry) => entry.update)]);
  }

  /** Called after every change, with whether it was typed here. */
  onChange(listener: (local: boolean) => void): () => void {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }

  /** Called with every update the text takes in: `source` is null for edits made on this device. */
  onUpdate(listener: (update: Uint8Array, source: string | null) => void): () => void {
    this.updateListeners.add(listener);
    return () => this.updateListeners.delete(listener);
  }

  /** Called just before an update from elsewhere changes the text, while anchors can still be taken. */
  beforeRemote(listener: () => void): () => void {
    this.beforeRemoteListeners.add(listener);
    return () => this.beforeRemoteListeners.delete(listener);
  }

  destroy(): void {
    this.undo.destroy();
    this.doc.destroy();
  }
}

/** One update with the effect of all of `updates`. */
export function mergeUpdates(updates: Uint8Array[]): Uint8Array {
  if (updates.length === 1) return updates[0]!;
  return Y.mergeUpdates(updates);
}
