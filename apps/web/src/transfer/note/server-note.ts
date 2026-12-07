import { ApiErrorCode } from "@onesend/shared/contract";
import type { NoteEvent } from "@onesend/shared/contract";
import type { Bytes, SessionKey } from "@onesend/shared/protocol";
import { deriveNoteKey, fromBase64Url, openNote, sealNote } from "@onesend/shared/protocol";

import type { ApiClient } from "../api";
import { ApiError } from "../errors";
import { mergeUpdates, SharedText } from "./shared-text";

/**
 * The session's shared note on the server (docs/PROTOCOL.md, section 11).
 *
 * Edits typed here are batched, sealed and sent; the server stores them as
 * entries it numbers in order and announces each one on the event stream.
 * This device applies every entry it hears of and keeps track of the last
 * one up to which it has them all; when it misses one (the stream dropped),
 * it reads the stored note again. Applying an entry twice changes nothing,
 * so catching up is always safe.
 *
 * When the server says the log has grown, the device that wrote last stores
 * a snapshot: the whole note, sealed, which replaces the entries it merges.
 */

export type NoteApi = Pick<ApiClient, "note" | "writeNote" | "writeNoteSnapshot">;

/** Where the server note stands, for the page to say. */
export type ServerNoteStatus =
  /** Reading the stored note for the first time. */
  | "loading"
  /** Everything typed here is stored. */
  | "saved"
  /** Edits are waiting to be stored, or on their way. */
  | "saving"
  /** The server cannot be reached; edits stay here and are sent again. */
  | "offline"
  /** The session is closed to this device: the note can be neither read nor written for now. */
  | "locked"
  /** The owner no longer lets this device edit: what it typed before it knew stays here, unsent. */
  | "refused"
  /** The session is over. */
  | "ended";

export interface ServerNoteOptions {
  api: NoteApi;
  code: string;
  ticket: string;
  sessionKey: SessionKey;
  /** Called whenever `status` changes. Changes of the text are announced by `text.onChange`. */
  onStatus?: (status: ServerNoteStatus) => void;
}

/** An edit waits this long for more before it is sent… */
const SEND_AFTER_IDLE_MS = 250;
/** …but no longer than this after the first unsent one, so a steady typist is seen too. */
const SEND_AT_LATEST_MS = 1000;
/** Edits go in batches of at most this many bytes. */
const MAX_BATCH_BYTES = 256 * 1024;
/** Delays before trying again after a failure: 1 s, 2 s, 4 s … at most 15 s. */
const MAX_RETRY_MS = 15_000;
/** A request made while the page closes may carry at most this much (browsers allow 64 KiB in all). */
const KEEPALIVE_BYTES = 60 * 1024;

/** While the note is in one of these, the server would take no edit: none is sent. */
const NOT_SENDING: ReadonlySet<ServerNoteStatus> = new Set(["locked", "refused", "ended"]);

export class ServerNote {
  readonly text = new SharedText();
  status: ServerNoteStatus = "loading";

  /** Every entry up to this one has been applied here. */
  private contiguous = 0;
  /** The stored note must be read before events can be trusted to follow on. */
  private needsRead = true;
  private readQueued = false;
  /** Reads and events, handled one at a time, in order. */
  private inbox: Promise<void> = Promise.resolve();
  private readonly noteKey: Promise<CryptoKey>;

  /** Edits typed here and not stored yet, oldest first. */
  private unsent: Uint8Array[] = [];
  private firstUnsentAt = 0;
  private sending = false;
  private compacting = false;
  private sendTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private disposed = false;
  private readonly stopListening: () => void;

  constructor(private readonly options: ServerNoteOptions) {
    this.noteKey = deriveNoteKey(options.sessionKey);
    this.stopListening = this.text.onUpdate((update, source) => {
      if (source === null) this.queueEdit(update);
    });
  }

  /**
   * Reads the stored note. Call it once the event stream is listened to, and
   * again whenever the stream reconnects, or the session is open to this
   * device again or lets it edit again.
   */
  refresh(): void {
    if (this.disposed) return;
    this.needsRead = true;
    if (this.readQueued) return;
    this.readQueued = true;
    this.inbox = this.inbox.then(() => this.read()).catch(() => undefined);
  }

  /** An entry the server announced on the event stream. */
  handleEvent(event: NoteEvent): void {
    if (this.disposed) return;
    this.inbox = this.inbox.then(() => this.onEvent(event)).catch(() => undefined);
  }

  /**
   * The last entry the session view reports. A device whose event stream is
   * down learns from it that the note moved on.
   */
  noteLast(last: number): void {
    if (last > this.contiguous && !this.needsRead) this.refresh();
  }

  /** Sends what is not stored yet at once: the page is being hidden or closed. */
  flush(): void {
    if (this.sendTimer) clearTimeout(this.sendTimer);
    this.sendTimer = null;
    if (this.sending || this.unsent.length === 0 || NOT_SENDING.has(this.status)) return;
    void this.send(true);
  }

  dispose(): void {
    if (this.disposed) return;
    this.flush();
    this.disposed = true;
    if (this.sendTimer) clearTimeout(this.sendTimer);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.stopListening();
  }

  // ── Reading ───────────────────────────────────────────────────────────────

  private async read(): Promise<void> {
    this.readQueued = false;
    if (this.disposed) return;
    const { api, code, ticket } = this.options;
    let note: Awaited<ReturnType<NoteApi["note"]>>;
    try {
      note = await api.note(code, ticket);
    } catch (error) {
      this.failed(error);
      return;
    }
    const key = await this.noteKey;
    for (const entry of note.entries) await this.applySealed(key, entry.data);
    this.contiguous = Math.max(this.contiguous, note.last);
    this.needsRead = false;
    this.failures = 0;
    if (this.status !== "saving" && this.status !== "ended") {
      if (this.unsent.length > 0 || this.sending) this.setStatus("saving");
      else this.setStatus("saved");
    }
    // Edits typed while the note was locked or out of reach can go now.
    this.scheduleSend(0);
  }

  private async onEvent(event: NoteEvent): Promise<void> {
    // While a read is due it covers this entry; an entry up to `contiguous` is known.
    if (this.disposed || this.needsRead || event.seq <= this.contiguous) return;
    if (event.seq > this.contiguous + 1) {
      this.refresh(); // One was missed: read the stored note again.
      return;
    }
    if (event.data) await this.applySealed(await this.noteKey, fromBase64Url(event.data));
    this.contiguous = event.seq;
  }

  private async applySealed(key: CryptoKey, sealed: Bytes): Promise<void> {
    try {
      this.text.apply(await openNote(key, "server", "update", sealed), "server");
    } catch {
      // Not sealed with this session's key, or not an update. Another
      // participant or the server sent something broken: it is skipped, and
      // the next snapshot drops it from the log.
    }
  }

  // ── Sending ───────────────────────────────────────────────────────────────

  private queueEdit(update: Uint8Array): void {
    if (this.disposed) return;
    const now = Date.now();
    if (this.unsent.length === 0) this.firstUnsentAt = now;
    this.unsent.push(update);
    if (this.status === "saved") this.setStatus("saving");
    const waited = now - this.firstUnsentAt;
    this.scheduleSend(Math.max(0, Math.min(SEND_AFTER_IDLE_MS, SEND_AT_LATEST_MS - waited)));
  }

  private scheduleSend(delay: number): void {
    if (this.disposed || this.sending || this.retryTimer || this.unsent.length === 0) return;
    if (NOT_SENDING.has(this.status)) return;
    if (this.sendTimer) clearTimeout(this.sendTimer);
    this.sendTimer = setTimeout(() => {
      this.sendTimer = null;
      void this.send(false);
    }, delay);
  }

  private async send(closing: boolean): Promise<void> {
    if (this.sending || this.unsent.length === 0) return;
    this.sending = true;
    let count = 0;
    let bytes = 0;
    while (
      count < this.unsent.length &&
      (count === 0 || bytes + this.unsent[count]!.length <= MAX_BATCH_BYTES)
    ) {
      bytes += this.unsent[count]!.length;
      count += 1;
    }
    const batch = this.unsent.splice(0, count);
    if (this.unsent.length > 0) this.firstUnsentAt = Date.now();
    else this.firstUnsentAt = 0;
    const { api, code, ticket } = this.options;
    try {
      const sealed = await sealNote(await this.noteKey, "server", "update", mergeUpdates(batch));
      const result = await api.writeNote(code, ticket, sealed, {
        keepalive: closing && sealed.length <= KEEPALIVE_BYTES,
      });
      this.sending = false;
      this.failures = 0;
      if (result.compact) void this.compact();
      if (this.unsent.length > 0) this.scheduleSend(0);
      else if (this.status === "saving" || this.status === "offline") this.setStatus("saved");
    } catch (error) {
      this.sending = false;
      // Nothing typed is lost: the batch goes back to the front.
      this.unsent.unshift(...batch);
      if (error instanceof ApiError && error.code === ApiErrorCode.noteFull) await this.compact();
      this.failed(error);
    }
  }

  /** Stores the whole note as a snapshot that merges every entry up to `contiguous`. */
  private async compact(): Promise<void> {
    if (this.compacting || this.needsRead || this.contiguous === 0 || this.disposed) return;
    this.compacting = true;
    // Everything up to `covers` has been applied, so the snapshot taken below holds it all.
    const covers = this.contiguous;
    try {
      const sealed = await sealNote(await this.noteKey, "server", "update", this.text.missing());
      await this.options.api.writeNoteSnapshot(
        this.options.code,
        this.options.ticket,
        covers,
        sealed,
      );
    } catch {
      // Another device stored a newer snapshot, or the server is out of reach.
      // The server asks the next writer again.
    } finally {
      this.compacting = false;
    }
  }

  // ── Failures ──────────────────────────────────────────────────────────────

  /** Decides what a failed read or send means, and when to try again. */
  private failed(error: unknown): void {
    if (this.disposed) return;
    if (error instanceof ApiError) {
      // Nothing to retry until the owner changes it back; the page calls `refresh` then.
      if (error.code === ApiErrorCode.sessionLocked || error.code === ApiErrorCode.enterAgain) {
        this.setStatus("locked");
        return;
      }
      if (error.code === ApiErrorCode.ownerOnly) {
        this.setStatus("refused");
        return;
      }
      if (error.code === ApiErrorCode.ticketInvalid) {
        this.setStatus("ended");
        return;
      }
    }
    this.failures += 1;
    if (!(error instanceof ApiError && error.code === ApiErrorCode.noteFull))
      this.setStatus("offline");
    const delay = Math.min(MAX_RETRY_MS, 1000 * 2 ** (this.failures - 1));
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.needsRead) this.refresh();
      else this.scheduleSend(0);
    }, delay);
  }

  private setStatus(status: ServerNoteStatus): void {
    if (this.status === status || this.disposed) return;
    this.status = status;
    this.options.onStatus?.(status);
  }
}
