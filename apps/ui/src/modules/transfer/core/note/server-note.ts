import type { NoteEvent } from "@onesend/server/contract";
import { ApiErrorCode } from "@onesend/server/contract";
import type { Bytes, SessionKey } from "@onesend/server/protocol";
import { deriveNoteKey, fromBase64Url, openNote, sealNote } from "@onesend/server/protocol";

import { ApiError } from "../../transfer.errors";
import type { ApiClient } from "../api";
import { mergeUpdates, SharedText } from "./shared-text";

export type NoteApi = Pick<ApiClient, "note" | "writeNote" | "writeNoteSnapshot">;

export type ServerNoteStatus =
  "loading" | "saved" | "saving" | "offline" | "locked" | "refused" | "ended";

export interface ServerNoteOptions {
  api: NoteApi;
  code: string;
  ticket: string;
  sessionKey: SessionKey;
  onStatus?: (status: ServerNoteStatus) => void;
}

const SEND_AFTER_IDLE_MS = 250;
const SEND_AT_LATEST_MS = 1000;
const MAX_BATCH_BYTES = 256 * 1024;
const MAX_RETRY_MS = 15_000;
const KEEPALIVE_BYTES = 60 * 1024;

const NOT_SENDING: ReadonlySet<ServerNoteStatus> = new Set(["locked", "refused", "ended"]);

export class ServerNote {
  readonly text = new SharedText();
  status: ServerNoteStatus = "loading";

  private contiguous = 0;
  private needsRead = true;
  private readQueued = false;
  private inbox: Promise<void> = Promise.resolve();
  private readonly noteKey: Promise<CryptoKey>;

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

  refresh(): void {
    if (this.disposed) return;
    this.needsRead = true;
    if (this.readQueued) return;
    this.readQueued = true;
    this.inbox = this.inbox.then(() => this.read()).catch(() => undefined);
  }

  handleEvent(event: NoteEvent): void {
    if (this.disposed) return;
    this.inbox = this.inbox.then(() => this.onEvent(event)).catch(() => undefined);
  }

  noteLast(last: number): void {
    if (last > this.contiguous && !this.needsRead) this.refresh();
  }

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
    this.scheduleSend(0);
  }

  private async onEvent(event: NoteEvent): Promise<void> {
    if (this.disposed || this.needsRead || event.seq <= this.contiguous) return;
    if (event.seq > this.contiguous + 1) {
      this.refresh();
      return;
    }
    if (event.data) await this.applySealed(await this.noteKey, fromBase64Url(event.data));
    this.contiguous = event.seq;
  }

  private async applySealed(key: CryptoKey, sealed: Bytes): Promise<void> {
    try {
      this.text.apply(await openNote(key, "server", "update", sealed), "server");
    } catch {}
  }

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
      this.unsent.unshift(...batch);
      if (error instanceof ApiError && error.code === ApiErrorCode.noteFull) await this.compact();
      this.failed(error);
    }
  }

  private async compact(): Promise<void> {
    if (this.compacting || this.needsRead || this.contiguous === 0 || this.disposed) return;
    this.compacting = true;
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
    } finally {
      this.compacting = false;
    }
  }

  private failed(error: unknown): void {
    if (this.disposed) return;
    if (error instanceof ApiError) {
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
