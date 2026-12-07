import type { NoteEvent } from "@onesend/shared/contract";
import type { Bytes, SessionKey } from "@onesend/shared/protocol";
import {
  deriveNoteKey,
  generateSessionKeyBytes,
  importSessionKey,
  MAX_NOTE_TEXT_BYTES,
  openNote,
  toBase64Url,
} from "@onesend/shared/protocol";
import { beforeEach, describe, expect, it } from "vitest";
import * as Y from "yjs";

import { ApiError, TransferError } from "../errors";
import type { NoteApi } from "../note/server-note";
import { ServerNote } from "../note/server-note";
import { editBetween, NoteUpdateRefused, SharedText } from "../note/shared-text";

async function waitFor(test: () => boolean, ms = 3000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!test()) {
    if (Date.now() > deadline) throw new Error("condition not met in time");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** Two copies that hear each other's updates at once. */
function pair(): [SharedText, SharedText] {
  const a = new SharedText();
  const b = new SharedText();
  a.onUpdate((update, source) => source === null && b.apply(update, "a"));
  b.onUpdate((update, source) => source === null && a.apply(update, "b"));
  return [a, b];
}

describe("the edit between two texts", () => {
  it("is one insertion, deletion or replacement", () => {
    expect(editBetween("hello", "hello")).toBeNull();
    expect(editBetween("hello", "hello world")).toEqual({ index: 5, remove: 0, insert: " world" });
    expect(editBetween("hello world", "hello")).toEqual({ index: 5, remove: 6, insert: "" });
    expect(editBetween("cà phê", "cà phê sữa")).toEqual({ index: 6, remove: 0, insert: " sữa" });
    expect(editBetween("abcdef", "abXYef")).toEqual({ index: 2, remove: 2, insert: "XY" });
  });

  it("goes where the caret is when the text alone cannot tell", () => {
    expect(editBetween("aa", "aaa")).toEqual({ index: 2, remove: 0, insert: "a" });
    expect(editBetween("aa", "aaa", 1)).toEqual({ index: 0, remove: 0, insert: "a" });
    expect(editBetween("abab", "ababab", 4)).toEqual({ index: 2, remove: 0, insert: "ab" });
  });

  it("never splits an emoji or another character outside the basic plane", () => {
    expect(editBetween("a😀b", "a😃b")).toEqual({ index: 1, remove: 2, insert: "😃" });
    const edit = editBetween("😀", "😀😀", 4)!;
    expect(edit.insert).toBe("😀");
  });
});

describe("a shared text", () => {
  it("merges edits made at the same time on two devices", () => {
    const a = new SharedText();
    const b = new SharedText();
    a.edit({ index: 0, remove: 0, insert: "chào" });
    b.apply(a.missing(), "a");
    // Each edits without having seen the other's edit.
    a.edit({ index: 0, remove: 0, insert: "Xin " });
    b.edit({ index: 4, remove: 0, insert: " bạn" });
    a.apply(b.missing(a.stateVector()), "b");
    b.apply(a.missing(b.stateVector()), "a");
    expect(a.value()).toBe("Xin chào bạn");
    expect(b.value()).toBe(a.value());
  });

  it("keeps an anchor in place while others insert before it", () => {
    const [a, b] = pair();
    a.edit({ index: 0, remove: 0, insert: "hello world" });
    const anchor = b.anchor(6);
    a.edit({ index: 0, remove: 0, insert: "»» " });
    expect(b.value()).toBe("»» hello world");
    expect(b.resolve(anchor)).toBe(9);
  });

  it("holds updates from elsewhere back until released, without losing them", () => {
    const [a, b] = pair();
    a.edit({ index: 0, remove: 0, insert: "một" });
    b.hold();
    a.edit({ index: 3, remove: 0, insert: " hai" });
    expect(b.value()).toBe("một");
    // What b reports as its content includes what it holds.
    const fresh = new SharedText();
    fresh.apply(b.missing(), "b");
    expect(fresh.value()).toBe("một hai");
    b.release();
    expect(b.value()).toBe("một hai");
  });

  it("undoes only what was typed on this device", () => {
    const [a, b] = pair();
    a.edit({ index: 0, remove: 0, insert: "A" });
    b.edit({ index: 1, remove: 0, insert: "B" });
    b.undoLast();
    expect(a.value()).toBe("A");
    b.redoLast();
    expect(a.value()).toBe("AB");
  });

  it("refuses to grow past 64 KiB, but always lets the text shrink", () => {
    const text = new SharedText();
    expect(text.accepts("a".repeat(MAX_NOTE_TEXT_BYTES))).toBe(true);
    expect(text.accepts("a".repeat(MAX_NOTE_TEXT_BYTES + 1))).toBe(false);
    // Four UTF-8 bytes each: an emoji counts as four.
    expect(text.accepts("😀".repeat(MAX_NOTE_TEXT_BYTES / 4 + 1))).toBe(false);
    text.apply(
      (() => {
        const big = new SharedText();
        big.edit({ index: 0, remove: 0, insert: "b".repeat(MAX_NOTE_TEXT_BYTES + 10) });
        return big.missing();
      })(),
      "someone",
    );
    expect(text.accepts("b".repeat(MAX_NOTE_TEXT_BYTES + 5))).toBe(true);
  });

  it("refuses bytes that are not an update, unchanged", () => {
    const text = new SharedText();
    text.edit({ index: 0, remove: 0, insert: "giữ nguyên" });
    expect(() => text.apply(Uint8Array.of(9, 9, 9, 9), "x")).toThrow();
    expect(text.value()).toBe("giữ nguyên");
  });

  it("takes plain text in this note only", () => {
    const text = new SharedText();
    text.edit({ index: 0, remove: 0, insert: "chữ" });
    /** An update another participant crafted on a copy of the note. */
    const crafted = (build: (doc: Y.Doc) => void): Uint8Array => {
      const doc = new Y.Doc();
      Y.applyUpdate(doc, text.missing());
      const before = Y.encodeStateVector(doc);
      build(doc);
      return Y.encodeStateAsUpdate(doc, before);
    };
    for (const update of [
      crafted((doc) => doc.getText("note").insertEmbed(1, { image: "x" })),
      crafted((doc) => doc.getText("note").insert(1, "đậm", { bold: true })),
      crafted((doc) => doc.getMap("other").set("key", "value")),
      crafted((doc) => doc.getText("other").insert(0, "elsewhere")),
    ]) {
      expect(() => text.apply(update, "peer")).toThrow(NoteUpdateRefused);
    }
    expect(text.value()).toBe("chữ");
    text.apply(
      crafted((doc) => doc.getText("note").insert(3, " thường")),
      "peer",
    );
    expect(text.value()).toBe("chữ thường");
  });

  it("refuses edits that depend on edits it lacks, so that none waits unseen", () => {
    const source = new SharedText();
    source.edit({ index: 0, remove: 0, insert: "một" });
    const first = source.missing();
    const known = source.stateVector();
    source.edit({ index: 3, remove: 0, insert: " hai" });
    const second = source.missing(known);

    const text = new SharedText();
    expect(() => text.apply(second, "peer")).toThrow(NoteUpdateRefused);
    text.apply(first, "peer");
    text.apply(second, "peer");
    expect(text.value()).toBe("một hai");
  });

  it("holds an edit that follows one it already holds", () => {
    const [a, b] = pair();
    a.edit({ index: 0, remove: 0, insert: "một" });
    b.hold();
    a.edit({ index: 3, remove: 0, insert: " hai" });
    a.edit({ index: 7, remove: 0, insert: " ba" });
    b.release();
    expect(b.value()).toBe("một hai ba");
  });

  it("refuses a note made too long by edits from elsewhere", () => {
    const big = new SharedText();
    big.edit({ index: 0, remove: 0, insert: "x".repeat(2 * MAX_NOTE_TEXT_BYTES + 1) });
    const text = new SharedText();
    expect(() => text.apply(big.missing(), "peer")).toThrow(NoteUpdateRefused);
    expect(text.value()).toBe("");
  });

  it("refuses edits from more writers than a note ever has, without first merging them", () => {
    const writers = Array.from({ length: 1100 }, () => {
      const doc = new Y.Doc();
      doc.getText("note").insert(0, "a");
      return Y.encodeStateAsUpdate(doc);
    });
    const text = new SharedText();
    const started = Date.now();
    expect(() => text.apply(Y.mergeUpdates(writers), "peer")).toThrow(NoteUpdateRefused);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(text.value()).toBe("");
  });
});

/** The server's part of the note, as the session object plays it. */
class FakeNoteServer implements NoteApi {
  entries: { seq: number; data: Bytes; snapshot: boolean; covers: number }[] = [];
  last = 0;
  locked = false;
  /** The owner's password has put the device out. */
  outside = false;
  /** Only the owner may edit. */
  readOnly = false;
  unreachable = false;
  compactAfter = Number.POSITIVE_INFINITY;
  writes = 0;
  refusals = 0;
  private readonly listeners = new Set<(event: NoteEvent) => void>();

  /** Delivers events to `note`, as its event stream would; `drop` loses some. */
  listen(note: ServerNote, drop: () => boolean = () => false): void {
    this.listeners.add((event) =>
      setTimeout(() => {
        if (!drop()) note.handleEvent(event);
      }, 0),
    );
  }

  private check(): void {
    if (this.unreachable) throw new TransferError("network", "the server could not be reached");
    if (this.locked) throw new ApiError(423, "SESSION_LOCKED");
    if (this.outside) throw new ApiError(401, "ENTER_AGAIN");
  }

  private emit(event: NoteEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  note() {
    this.check();
    return Promise.resolve({
      last: this.last,
      entries: this.entries.map(({ seq, data }) => ({ seq, data })),
    });
  }

  writeNote(_code: string, _ticket: string, sealed: Bytes) {
    this.check();
    if (this.readOnly) {
      this.refusals += 1;
      throw new ApiError(403, "OWNER_ONLY");
    }
    const seq = ++this.last;
    this.writes += 1;
    this.entries.push({ seq, data: sealed, snapshot: false, covers: 0 });
    this.emit({ type: "note", seq, data: toBase64Url(sealed) });
    const updates = this.entries.filter((entry) => !entry.snapshot).length;
    return Promise.resolve({ seq, compact: updates >= this.compactAfter });
  }

  writeNoteSnapshot(_code: string, _ticket: string, covers: number, sealed: Bytes) {
    this.check();
    const current = Math.max(0, ...this.entries.filter((e) => e.snapshot).map((e) => e.covers));
    if (covers <= current || covers > this.last) throw new ApiError(409, "NOTE_STALE");
    const seq = ++this.last;
    this.entries = this.entries.filter((entry) => entry.seq > covers && !entry.snapshot);
    this.entries.push({ seq, data: sealed, snapshot: true, covers });
    this.emit({ type: "note", seq, data: null });
    return Promise.resolve({ seq, compact: false });
  }
}

describe("the server note", () => {
  let server: FakeNoteServer;
  let sessionKey: SessionKey;

  beforeEach(async () => {
    server = new FakeNoteServer();
    sessionKey = await importSessionKey(generateSessionKeyBytes());
  });

  async function device(drop?: () => boolean): Promise<ServerNote> {
    const note = new ServerNote({ api: server, code: "12345678", ticket: "t", sessionKey });
    server.listen(note, drop);
    note.refresh();
    await waitFor(() => note.status !== "loading");
    return note;
  }

  function type(note: ServerNote, text: string): void {
    note.text.edit({ index: note.text.value().length, remove: 0, insert: text });
  }

  it("shows each device what the others type, while the server holds only sealed bytes", async () => {
    const a = await device();
    const b = await device();
    type(a, "Wi-Fi: cà-phê-sữa-đá");
    await waitFor(() => b.text.value() === "Wi-Fi: cà-phê-sữa-đá");
    type(b, " ✓");
    await waitFor(() => a.text.value() === "Wi-Fi: cà-phê-sữa-đá ✓");
    await waitFor(() => a.status === "saved" && b.status === "saved");

    const noteKey = await deriveNoteKey(sessionKey);
    for (const entry of server.entries) {
      expect(new TextDecoder().decode(entry.data)).not.toContain("Wi-Fi");
      // Each entry opens as an update of the server's note, and as nothing else.
      await expect(openNote(noteKey, "server", "update", entry.data)).resolves.toBeDefined();
      await expect(openNote(noteKey, "lan", "update", entry.data)).rejects.toThrow();
    }
  });

  it("sends a burst of keystrokes as one edit", async () => {
    const a = await device();
    for (const letter of "xin chào") type(a, letter);
    expect(a.status).toBe("saving");
    await waitFor(() => a.status === "saved");
    expect(server.writes).toBe(1);
  });

  it("opens with what was written before", async () => {
    const a = await device();
    type(a, "viết trước");
    await waitFor(() => a.status === "saved");
    const late = await device();
    expect(late.text.value()).toBe("viết trước");
  });

  it("reads the note again when it notices it missed an edit", async () => {
    const a = await device();
    let dropping = true;
    const b = await device(() => dropping);
    type(a, "một");
    await waitFor(() => a.status === "saved");
    type(a, " hai");
    await waitFor(() => a.status === "saved");
    expect(b.text.value()).toBe("");

    dropping = false;
    type(a, " ba");
    await waitFor(() => b.text.value() === "một hai ba");
  });

  it("catches up from the session view when its event stream is down", async () => {
    const a = await device();
    const b = await device(() => true);
    type(a, "không có luồng sự kiện");
    await waitFor(() => a.status === "saved");
    b.noteLast(server.last);
    await waitFor(() => b.text.value() === "không có luồng sự kiện");
  });

  it("keeps what is typed while the server is out of reach, and sends it later", async () => {
    const a = await device();
    const b = await device();
    server.unreachable = true;
    type(a, "gõ khi mất mạng");
    await waitFor(() => a.status === "offline");
    server.unreachable = false;
    await waitFor(() => b.text.value() === "gõ khi mất mạng", 5000);
    await waitFor(() => a.status === "saved");
  });

  it("waits while the session is locked, and sends once it is read again", async () => {
    const a = await device();
    server.locked = true;
    type(a, "khoá");
    await waitFor(() => a.status === "locked");
    server.locked = false;
    a.refresh();
    await waitFor(() => a.status === "saved");
    expect((await device()).text.value()).toBe("khoá");
  });

  it("waits while the owner's password keeps it out, and sends once it is back", async () => {
    const a = await device();
    server.outside = true;
    type(a, "ở ngoài");
    await waitFor(() => a.status === "locked");
    server.outside = false;
    a.refresh();
    await waitFor(() => a.status === "saved");
    expect((await device()).text.value()).toBe("ở ngoài");
  });

  it("keeps what it typed as the owner turned editing off, until it may edit again", async () => {
    const a = await device();
    server.readOnly = true;
    type(a, "vừa gõ");
    await waitFor(() => a.status === "refused");
    // Nothing is tried again by itself, not even as the page closes.
    a.flush();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(server.refusals).toBe(1);
    expect(a.text.value()).toBe("vừa gõ");

    server.readOnly = false;
    a.refresh();
    await waitFor(() => a.status === "saved");
    expect((await device()).text.value()).toBe("vừa gõ");
  });

  it("stores a snapshot when asked, which a new device opens from alone", async () => {
    server.compactAfter = 3;
    const a = await device();
    for (const word of ["một", " hai", " ba", " bốn"]) {
      type(a, word);
      await waitFor(() => a.status === "saved");
    }
    await waitFor(() => server.entries.some((entry) => entry.snapshot));
    const late = await device();
    expect(late.text.value()).toBe("một hai ba bốn");
    expect(server.entries.length).toBeLessThan(4);
  });

  it("skips an entry it cannot open and opens the rest", async () => {
    const a = await device();
    type(a, "đọc được");
    await waitFor(() => a.status === "saved");
    server.entries.push({
      seq: ++server.last,
      data: new Uint8Array(400),
      snapshot: false,
      covers: 0,
    });
    const b = await device();
    expect(b.text.value()).toBe("đọc được");
  });
});
