import type {
  AccessInfoResponse as AccessInfo,
  ActivatePassResponse as ActivatedPass,
  ConfigResponse as Config,
  CreateSessionRequest,
  CreateSessionResponse as CreatedSession,
  DeclareFileRequest,
  DeleteFilesRequest,
  GrantResponse as Grant,
  JoinResponse as Joined,
  OrderRequest,
  OrderResponse as Order,
  OrderStatus as OrderState,
  PassView as Pass,
  ReplaceSlotRequest,
  ReportRequest,
  SessionView as View,
  SlotResponse as Slot,
  UpdateSessionRequest,
} from "@onesend/server/contract";
import {
  AccessInfoResponse,
  ActivatePassResponse,
  ApiErrorCode,
  ApiFailure,
  apiSuccess,
  ConfigResponse,
  CreateSessionResponse,
  GRANT_HEADER,
  GrantResponse,
  JoinResponse,
  MAX_FILES_PER_DELETE,
  NOTE_COVERS_HEADER,
  NoteResponse,
  NoteWriteResponse,
  OrderResponse,
  OrderStatus,
  PASS_HEADER,
  PassView,
  routes,
  SessionView,
  SlotResponse,
  SourceResponse,
  UploadStatusResponse,
} from "@onesend/server/contract";
import type { Bytes } from "@onesend/server/protocol";
import { fromBase64Url, join, MAX_SEALED_THUMB_BYTES, toBase64Url } from "@onesend/server/protocol";
import type { z } from "zod";

import { ApiError, TransferError } from "../transfer.errors";

export interface ChunkRequestOptions {
  signal?: AbortSignal;
  onProgress?: (bytes: number) => void;
}

export type ChunkUploader = (
  url: string,
  headers: Record<string, string>,
  body: Bytes,
  options: ChunkRequestOptions,
) => Promise<{ status: number; text: string }>;

export interface ApiClientOptions {
  baseUrl?: string;
  fetch?: typeof fetch;
  uploader?: ChunkUploader;
}

const KNOWN_CODES: ReadonlySet<string> = new Set(Object.values(ApiErrorCode));

export class ApiClient {
  private readonly baseUrl: string;
  private readonly fetch: typeof fetch;
  private readonly uploader: ChunkUploader;

  constructor(options: ApiClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? "";
    this.fetch = options.fetch ?? ((input, init) => fetch(input, init));
    this.uploader =
      options.uploader ?? ((url, headers, body, o) => this.fetchUpload(url, headers, body, o));
  }

  private async send(
    method: string,
    path: string,
    options: {
      ticket?: string;
      json?: unknown;
      bytes?: Bytes;
      signal?: AbortSignal;
      headers?: Record<string, string>;
      keepalive?: boolean;
    } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = { ...options.headers };
    if (options.ticket) headers.authorization = `Bearer ${options.ticket}`;
    if (options.json !== undefined) headers["content-type"] = "application/json";
    if (options.bytes) headers["content-type"] = "application/octet-stream";
    let response: Response;
    try {
      let body: Bytes | string | undefined = options.bytes;
      if (options.json !== undefined) body = JSON.stringify(options.json);
      response = await this.fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body,
        signal: options.signal,
        credentials: "same-origin",
        cache: "no-store",
        keepalive: options.keepalive,
      });
    } catch (error) {
      if (options.signal?.aborted) throw new TransferError("aborted", "the request was cancelled");
      throw new TransferError("network", `the server could not be reached: ${String(error)}`);
    }
    if (!response.ok) throw this.errorFrom(response.status, await response.text());
    return response;
  }

  private errorFrom(status: number, text: string): ApiError {
    try {
      const parsed = ApiFailure.safeParse(JSON.parse(text));
      if (parsed.success && KNOWN_CODES.has(parsed.data.error.code)) {
        const { code, retryAfter } = parsed.data.error;
        return new ApiError(status, code as ApiErrorCode, retryAfter ?? null);
      }
    } catch {}
    return new ApiError(status, "unknown");
  }

  private async json<T extends z.ZodType>(response: Response, schema: T): Promise<z.output<T>> {
    let value: unknown;
    try {
      value = await response.json();
    } catch {
      throw new TransferError("bad_response", "the server did not answer with JSON");
    }
    const parsed = apiSuccess(schema).safeParse(value);
    if (!parsed.success) {
      throw new TransferError("bad_response", "the server's answer does not match the contract");
    }
    return (parsed.data as { data: z.output<T> }).data;
  }

  async config(): Promise<Config> {
    return this.json(await this.send("GET", routes.config()), ConfigResponse);
  }

  async clearance(token: string): Promise<void> {
    await this.send("POST", routes.clearance(), { json: { token } });
  }

  async createSession(
    request: CreateSessionRequest,
    passToken?: string | null,
  ): Promise<CreatedSession> {
    let headers: Record<string, string> | undefined;
    if (passToken) headers = { [PASS_HEADER]: passToken };
    const response = await this.send("POST", routes.sessions(), {
      json: request,
      headers,
    });
    return this.json(response, CreateSessionResponse);
  }

  async createOrder(request: OrderRequest): Promise<Order> {
    return this.json(await this.send("POST", routes.orders(), { json: request }), OrderResponse);
  }

  async orderStatus(orderId: string): Promise<OrderState> {
    return this.json(await this.send("GET", routes.order(orderId)), OrderStatus);
  }

  async simulatePayment(orderId: string): Promise<void> {
    await this.send("POST", routes.simulatedPayment(orderId));
  }

  async activatePass(key: string, label: string): Promise<ActivatedPass> {
    return this.json(
      await this.send("POST", routes.passActivate(), { json: { key, label } }),
      ActivatePassResponse,
    );
  }

  async pass(token: string): Promise<Pass> {
    return this.json(await this.send("GET", routes.pass(), { ticket: token }), PassView);
  }

  async lookupPass(key: string): Promise<Pass> {
    return this.json(await this.send("POST", routes.passLookup(), { json: { key } }), PassView);
  }

  async revokePassDevice(
    deviceId: string,
    credential: { key: string } | { token: string },
  ): Promise<void> {
    let ticket: string | undefined;
    if ("token" in credential) ticket = credential.token;
    let key: string | null = null;
    if ("key" in credential) key = credential.key;
    await this.send("POST", routes.passDeviceRevoke(deviceId), {
      ticket,
      json: { key },
    });
  }

  async accessInfo(code: string): Promise<AccessInfo> {
    return this.json(await this.send("GET", routes.access(code)), AccessInfoResponse);
  }

  async join(code: string, accessToken: Bytes | null, ticket?: string): Promise<Joined> {
    let json: { accessToken?: string } = {};
    if (accessToken !== null) json = { accessToken: toBase64Url(accessToken) };
    const response = await this.send("POST", routes.join(code), { ticket, json });
    return this.json(response, JoinResponse);
  }

  async view(code: string, ticket: string, signal?: AbortSignal): Promise<View> {
    return this.json(await this.send("GET", routes.session(code), { ticket, signal }), SessionView);
  }

  async updateSession(code: string, ticket: string, request: UpdateSessionRequest): Promise<void> {
    await this.send("PATCH", routes.session(code), { ticket, json: request });
  }

  async slot(code: string, ticket: string): Promise<Slot> {
    return this.json(await this.send("GET", routes.slot(code), { ticket }), SlotResponse);
  }

  async replaceSlot(code: string, ticket: string, request: ReplaceSlotRequest): Promise<void> {
    await this.send("PUT", routes.slot(code), { ticket, json: request });
  }

  async lock(code: string, ticket: string): Promise<void> {
    await this.send("POST", routes.lock(code), { ticket });
  }

  async unlock(code: string, ticket: string): Promise<void> {
    await this.send("POST", routes.unlock(code), { ticket });
  }

  async destroy(code: string, ticket: string): Promise<void> {
    await this.send("DELETE", routes.session(code), { ticket });
  }

  async report(request: ReportRequest): Promise<void> {
    await this.send("POST", routes.reports(), { json: request });
  }

  async declareFile(code: string, ticket: string, request: DeclareFileRequest): Promise<Grant> {
    const response = await this.send("POST", routes.files(code), { ticket, json: request });
    return this.json(response, GrantResponse);
  }

  async refreshGrant(code: string, ticket: string, fileId: string): Promise<Grant> {
    return this.json(
      await this.send("POST", routes.grant(code, fileId), { ticket }),
      GrantResponse,
    );
  }

  async uploadStatus(
    code: string,
    ticket: string,
    fileId: string,
  ): Promise<{ chunks: number; committed: Bytes }> {
    const status = await this.json(
      await this.send("GET", routes.upload(code, fileId), { ticket }),
      UploadStatusResponse,
    );
    return { chunks: status.chunks, committed: fromBase64Url(status.committed) };
  }

  async deleteFile(code: string, ticket: string, fileId: string): Promise<void> {
    await this.send("DELETE", routes.file(code, fileId), { ticket });
  }

  async deleteFiles(code: string, ticket: string, fileIds: readonly string[]): Promise<void> {
    for (let start = 0; start < fileIds.length; start += MAX_FILES_PER_DELETE) {
      const json: DeleteFilesRequest = {
        fileIds: fileIds.slice(start, start + MAX_FILES_PER_DELETE),
      };
      await this.send("POST", routes.deleteFiles(code), { ticket, json });
    }
  }

  async startDownload(code: string, ticket: string, fileId: string): Promise<void> {
    await this.send("POST", routes.download(code, fileId), { ticket });
  }

  async completeDownload(code: string, ticket: string, fileId: string): Promise<void> {
    await this.send("DELETE", routes.download(code, fileId), { ticket });
  }

  async isUploaderPeer(
    code: string,
    ticket: string,
    fileId: string,
    peerId: string,
  ): Promise<boolean> {
    const response = await this.send("GET", routes.source(code, fileId, peerId), { ticket });
    return (await this.json(response, SourceResponse)).uploader;
  }

  async putThumb(code: string, fileId: string, grant: string, sealed: Bytes): Promise<void> {
    await this.send("PUT", routes.thumb(code, fileId), {
      bytes: sealed,
      headers: { [GRANT_HEADER]: grant },
    });
  }

  async getThumb(
    code: string,
    ticket: string,
    fileId: string,
    signal?: AbortSignal,
  ): Promise<Bytes> {
    const response = await this.send("GET", routes.thumb(code, fileId), { ticket, signal });
    return this.bytes(response, MAX_SEALED_THUMB_BYTES, { signal });
  }

  async note(
    code: string,
    ticket: string,
  ): Promise<{ last: number; entries: { seq: number; data: Bytes }[] }> {
    const note = await this.json(
      await this.send("GET", routes.note(code), { ticket }),
      NoteResponse,
    );
    return {
      last: note.last,
      entries: note.entries.map((entry) => ({ seq: entry.seq, data: fromBase64Url(entry.data) })),
    };
  }

  async writeNote(
    code: string,
    ticket: string,
    sealed: Bytes,
    options: { keepalive?: boolean } = {},
  ): Promise<NoteWriteResponse> {
    const response = await this.send("POST", routes.note(code), {
      ticket,
      bytes: sealed,
      keepalive: options.keepalive,
    });
    return this.json(response, NoteWriteResponse);
  }

  async writeNoteSnapshot(
    code: string,
    ticket: string,
    covers: number,
    sealed: Bytes,
  ): Promise<NoteWriteResponse> {
    const response = await this.send("POST", routes.noteSnapshot(code), {
      ticket,
      bytes: sealed,
      headers: { [NOTE_COVERS_HEADER]: String(covers) },
    });
    return this.json(response, NoteWriteResponse);
  }

  async putChunk(
    code: string,
    fileId: string,
    index: number,
    grant: string,
    sealed: Bytes,
    options: ChunkRequestOptions = {},
  ): Promise<void> {
    const url = `${this.baseUrl}${routes.chunk(code, fileId, index)}`;
    const headers = { [GRANT_HEADER]: grant, "content-type": "application/octet-stream" };
    const { status, text } = await this.uploader(url, headers, sealed, options);
    if (status < 200 || status >= 300) throw this.errorFrom(status, text);
  }

  private async fetchUpload(
    url: string,
    headers: Record<string, string>,
    body: Bytes,
    options: ChunkRequestOptions,
  ): Promise<{ status: number; text: string }> {
    let response: Response;
    try {
      response = await this.fetch(url, {
        method: "PUT",
        headers,
        body,
        signal: options.signal,
        credentials: "same-origin",
      });
    } catch (error) {
      if (options.signal?.aborted) throw new TransferError("aborted", "the upload was cancelled");
      throw new TransferError("network", `the chunk could not be sent: ${String(error)}`);
    }
    const text = await response.text();
    if (response.ok) options.onProgress?.(body.length);
    return { status: response.status, text };
  }

  async getChunk(
    code: string,
    ticket: string,
    fileId: string,
    index: number,
    maxBytes: number,
    options: ChunkRequestOptions = {},
  ): Promise<Bytes> {
    const response = await this.send("GET", routes.chunk(code, fileId, index), {
      ticket,
      signal: options.signal,
    });
    return this.bytes(response, maxBytes, options);
  }

  private async bytes(
    response: Response,
    maxBytes: number,
    options: ChunkRequestOptions,
  ): Promise<Bytes> {
    if (!response.body) throw new TransferError("bad_response", "the response has no body");
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) {
          await reader.cancel();
          throw new TransferError("bad_response", "the response is larger than it may be");
        }
        parts.push(value);
        options.onProgress?.(total);
      }
    } catch (error) {
      if (error instanceof TransferError) throw error;
      if (options.signal?.aborted) throw new TransferError("aborted", "the download was cancelled");
      throw new TransferError("network", `the response could not be read: ${String(error)}`);
    }
    return join(parts);
  }
}
