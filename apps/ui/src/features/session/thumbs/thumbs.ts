import type { FileEntry } from "@onesend/server/contract";
import type { Bytes } from "@onesend/server/protocol";
import { deriveThumbKey, fromHex, openThumb, sealThumb } from "@onesend/server/protocol";

import type { ApiClient, SessionHandle } from "../../../modules/transfer";
import { withRetry } from "../../../modules/transfer";
import { api } from "../../../shared/lib/api";
import { makeThumb } from "./make";
import { showThumb } from "./show";

const AT_ONCE = 4;

export interface ThumbTools {
  api: Pick<ApiClient, "getThumb" | "putThumb">;
  make: (file: File) => Promise<Bytes | null>;
  show: (jpeg: Bytes) => Promise<string | null>;
}

export class Thumbs {
  private readonly listeners = new Set<() => void>();
  private pictures: ReadonlyMap<string, string> = new Map();
  private files: ReadonlyMap<string, FileEntry> = new Map();
  private readonly listed = new Set<string>();
  private readonly sent = new Set<string>();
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

  seeFiles(entries: readonly FileEntry[]): void {
    this.files = new Map(entries.map((entry) => [entry.id, entry]));
    for (const id of this.files.keys()) this.listed.add(id);
    const left = new Map(this.pictures);
    for (const [id, url] of this.pictures) {
      if (this.files.has(id) || !this.listed.has(id)) continue;
      URL.revokeObjectURL(url);
      left.delete(id);
    }
    if (left.size < this.pictures.size) this.publish(left);
  }

  send(file: File, fileId: string, grant: string): void {
    if (this.sent.has(fileId)) return;
    this.sent.add(fileId);
    this.makeAndStore(file, fileId, grant, this.open.signal).catch(() => {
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

  close(): void {
    this.open.abort();
    this.open = new AbortController();
    for (const fileId of this.queue.splice(0)) this.asked.delete(fileId);
    this.sent.clear();
    for (const url of this.pictures.values()) URL.revokeObjectURL(url);
    this.publish(new Map());
  }
}
