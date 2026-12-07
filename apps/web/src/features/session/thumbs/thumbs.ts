import type { FileEntry } from "@onesend/shared/contract";
import type { Bytes } from "@onesend/shared/protocol";
import { deriveThumbKey, fromHex, openThumb, sealThumb } from "@onesend/shared/protocol";

import { api } from "../../../lib/api";
import type { ApiClient, SessionHandle } from "../../../transfer";
import { withRetry } from "../../../transfer";
import { makeThumb } from "./make";
import { showThumb } from "./show";

/** Thumbnails fetched at once. */
const AT_ONCE = 4;

/** What thumbnails are made, kept and shown with. Tests bring their own. */
export interface ThumbTools {
  api: Pick<ApiClient, "getThumb" | "putThumb">;
  /** A small JPEG of a file; null when none can be made. */
  make: (file: File) => Promise<Bytes | null>;
  /** The address of a JPEG; null when it may not be shown. */
  show: (jpeg: Bytes) => Promise<string | null>;
}

/**
 * The small pictures of a session's files. Those of the files this page sends
 * are made here, shown at once and stored for the other devices; the others'
 * are fetched as the list comes to them. Lives outside React, as `Transfers`
 * does; components read it through `subscribe` and `getSnapshot`.
 *
 * A file does without a picture well enough: nothing that goes wrong with one
 * is ever told.
 */
export class Thumbs {
  private readonly listeners = new Set<() => void>();
  /** Where the pictures are shown from, by file id. */
  private pictures: ReadonlyMap<string, string> = new Map();
  /** The session's files, as last listed, and all that ever were. */
  private files: ReadonlyMap<string, FileEntry> = new Map();
  private readonly listed = new Set<string>();
  /** Files sent from here that have had their picture made, or have none. */
  private readonly sent = new Set<string>();
  /** Files whose thumbnail is being fetched, or waits to be. */
  private readonly asked = new Set<string>();
  private readonly queue: string[] = [];
  private fetching = 0;
  private open = new AbortController();

  constructor(
    private readonly handle: SessionHandle,
    private readonly tools: ThumbTools = { api, make: makeThumb, show: showThumb },
  ) {}

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): ReadonlyMap<string, string> => this.pictures;

  private publish(pictures: ReadonlyMap<string, string>): void {
    this.pictures = pictures;
    for (const listener of this.listeners) listener();
  }

  /** The session's files, as listed again. Pictures of files that are gone are let go of. */
  seeFiles(entries: readonly FileEntry[]): void {
    this.files = new Map(entries.map((entry) => [entry.id, entry]));
    for (const id of this.files.keys()) this.listed.add(id);
    const left = new Map(this.pictures);
    for (const [id, url] of this.pictures) {
      // A file just sent from here may have a picture before it is listed.
      if (this.files.has(id) || !this.listed.has(id)) continue;
      URL.revokeObjectURL(url);
      left.delete(id);
    }
    if (left.size < this.pictures.size) this.publish(left);
  }

  /** A file this page sends: makes its picture, and stores it under the `grant` of the upload. */
  send(file: File, fileId: string, grant: string): void {
    if (this.sent.has(fileId)) return;
    this.sent.add(fileId);
    this.makeAndStore(file, fileId, grant, this.open.signal).catch(() => {
      // If the upload stops and goes on, so does this.
      this.sent.delete(fileId);
    });
  }

  private async makeAndStore(
    file: File,
    fileId: string,
    grant: string,
    signal: AbortSignal,
  ): Promise<void> {
    const jpeg = await this.tools.make(file);
    if (!jpeg || signal.aborted) return;
    await this.show(fileId, jpeg, signal);
    if (this.files.get(fileId)?.thumb) return;
    const id = fromHex(fileId);
    const sealed = await sealThumb(await deriveThumbKey(this.handle.sessionKey, id), id, jpeg);
    await this.tools.api.putThumb(this.handle.code, fileId, grant, sealed);
  }

  /** The list comes to a file that has a thumbnail: fetches it, unless it is here or on its way. */
  near = (fileId: string): void => {
    if (this.pictures.has(fileId) || this.asked.has(fileId)) return;
    this.asked.add(fileId);
    this.queue.push(fileId);
    this.pump();
  };

  private pump(): void {
    while (this.fetching < AT_ONCE) {
      const fileId = this.queue.shift();
      if (fileId === undefined) return;
      this.fetching += 1;
      void this.fetch(fileId, this.open.signal)
        .catch(() => undefined)
        .then(() => {
          this.fetching -= 1;
          this.asked.delete(fileId);
          this.pump();
        });
    }
  }

  private async fetch(fileId: string, signal: AbortSignal): Promise<void> {
    const { code, ticket, sessionKey } = this.handle;
    const sealed = await withRetry(() => this.tools.api.getThumb(code, ticket, fileId, signal), {
      attempts: 3,
      signal,
    });
    const id = fromHex(fileId);
    const jpeg = await openThumb(await deriveThumbKey(sessionKey, id), id, sealed);
    await this.show(fileId, jpeg, signal);
  }

  private async show(fileId: string, jpeg: Bytes, signal: AbortSignal): Promise<void> {
    const url = await this.tools.show(jpeg);
    if (url === null) return;
    if (signal.aborted || this.pictures.has(fileId)) URL.revokeObjectURL(url);
    else this.publish(new Map(this.pictures).set(fileId, url));
  }

  /** Lets go of everything, for when the page leaves the session. */
  close(): void {
    this.open.abort();
    this.open = new AbortController();
    for (const fileId of this.queue.splice(0)) this.asked.delete(fileId);
    this.sent.clear();
    for (const url of this.pictures.values()) URL.revokeObjectURL(url);
    this.publish(new Map());
  }
}
