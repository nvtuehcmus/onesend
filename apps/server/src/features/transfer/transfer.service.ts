import type { BlobBody, BlobStore } from "../../modules/storage";
import { blobKeys, createBlobStore } from "../../modules/storage";
import type {
  DeclareFileRequest,
  GrantResponse,
  SourceResponse,
  UploadStatusResponse,
} from "../../shared/contract";
import { ApiErrorCode } from "../../shared/contract";
import { fail } from "../../shared/error";
import { CHUNK_OVERHEAD_BYTES } from "../../shared/protocol";
import type { GrantClaims } from "../../shared/token";
import { signGrant, verifyGrant } from "../../shared/token";
import type { UploadClaims } from "../session/session.types";

export class TransferService {
  private readonly blobs: BlobStore;

  constructor(private readonly env: Env) {
    this.blobs = createBlobStore(env);
  }

  private object(code: string) {
    return this.env.SESSIONS.getByName(code);
  }

  private async grant(claims: UploadClaims): Promise<GrantResponse> {
    const expiresAt = Date.now() + claims.grantTtlSeconds * 1000;
    const grant = await signGrant(this.env.SIGNING_KEY, {
      code: claims.code,
      uid: claims.uid,
      fileId: claims.fileId,
      chunks: claims.chunks,
      maxBytes: claims.maxBytes,
      lastBytes: claims.lastBytes,
      expiresAt,
    });
    return { grant, grantExpiresAt: expiresAt };
  }

  async declare(
    code: string,
    ticket: string,
    request: DeclareFileRequest,
    network: string,
  ): Promise<GrantResponse> {
    const result = await this.object(code).declareFile(ticket, request, network);
    if (!result.ok) fail(result.error);
    return this.grant(result.claims);
  }

  async refreshGrant(code: string, ticket: string, fileId: string): Promise<GrantResponse> {
    const result = await this.object(code).uploadClaims(ticket, fileId);
    if (!result.ok) fail(result.error);
    return this.grant(result.claims);
  }

  private async granted(
    code: string,
    fileId: string,
    grant: string | undefined,
  ): Promise<GrantClaims> {
    let claims: GrantClaims | null = null;
    if (grant) claims = await verifyGrant(this.env.SIGNING_KEY, grant, Date.now());
    if (!claims || claims.code !== code || claims.fileId !== fileId) {
      fail(ApiErrorCode.grantInvalid);
    }
    return claims;
  }

  async uploadStatus(code: string, ticket: string, fileId: string): Promise<UploadStatusResponse> {
    const result = await this.object(code).uploadStatus(ticket, fileId);
    if (!result.ok) fail(result.error);
    return { chunks: result.chunks, committed: result.committed };
  }

  async putChunk(input: {
    code: string;
    fileId: string;
    index: number;
    grant: string | undefined;
    contentLength: string | undefined;
    body: ReadableStream | null;
    keepAlive?: (work: Promise<unknown>) => void;
  }): Promise<void> {
    const claims = await this.granted(input.code, input.fileId, input.grant);
    if (input.index >= claims.chunks) fail(ApiErrorCode.badRequest);
    if (!input.contentLength || !/^[0-9]{1,12}$/.test(input.contentLength)) {
      fail(ApiErrorCode.lengthRequired);
    }
    const length = Number(input.contentLength);
    if (length < CHUNK_OVERHEAD_BYTES) fail(ApiErrorCode.badRequest);
    let largest = claims.maxBytes;
    if (input.index === claims.chunks - 1) largest = claims.lastBytes ?? largest;
    if (length > largest) fail(ApiErrorCode.payloadTooLarge);
    if (!input.body) fail(ApiErrorCode.badRequest);

    const key = blobKeys.chunk(claims.uid, input.fileId, input.index);
    let stored: number;
    try {
      stored = await this.blobs.putStream(key, input.body);
    } catch {
      fail(ApiErrorCode.chunkRejected);
    }
    const settle = (async () => {
      const outcome = await this.object(input.code).commitChunk(
        claims.uid,
        input.fileId,
        input.index,
        stored,
      );
      if (outcome === "refused") await this.blobs.delete([key]);
      return outcome;
    })();
    input.keepAlive?.(settle.catch(() => undefined));
    if ((await settle) !== "kept") fail(ApiErrorCode.chunkRejected);
  }

  async getChunk(code: string, ticket: string, fileId: string, index: number): Promise<BlobBody> {
    const result = await this.object(code).chunkKey(ticket, fileId, index);
    if (!result.ok) fail(result.error);
    const blob = await this.blobs.get(result.key);
    if (!blob) fail(ApiErrorCode.notFound);
    return blob;
  }

  async putThumb(input: {
    code: string;
    fileId: string;
    grant: string | undefined;
    read: () => Promise<Uint8Array>;
  }): Promise<void> {
    const { uid } = await this.granted(input.code, input.fileId, input.grant);
    const sealed = await input.read();
    const result = await this.object(input.code).storeThumb(uid, input.fileId, sealed);
    if (!result.ok) fail(result.error);
  }

  async getThumb(code: string, ticket: string, fileId: string): Promise<BlobBody> {
    const result = await this.object(code).thumbKey(ticket, fileId);
    if (!result.ok) fail(result.error);
    const blob = await this.blobs.get(result.key);
    if (!blob) fail(ApiErrorCode.notFound);
    return blob;
  }

  async startDownload(code: string, ticket: string, fileId: string): Promise<void> {
    const result = await this.object(code).startDownload(ticket, fileId);
    if (!result.ok) fail(result.error);
  }

  async isUploaderPeer(
    code: string,
    ticket: string,
    fileId: string,
    peerId: string,
  ): Promise<SourceResponse> {
    const result = await this.object(code).isUploaderPeer(ticket, fileId, peerId);
    if (!result.ok) fail(result.error);
    return { uploader: result.uploader };
  }

  async completeDownload(code: string, ticket: string, fileId: string): Promise<void> {
    const result = await this.object(code).completeDownload(ticket, fileId);
    if (!result.ok) fail(result.error);
  }

  async deleteFile(code: string, ticket: string, fileId: string): Promise<void> {
    const result = await this.object(code).deleteFile(ticket, fileId);
    if (!result.ok) fail(result.error);
  }

  async deleteFiles(code: string, ticket: string, fileIds: readonly string[]): Promise<void> {
    const result = await this.object(code).deleteFiles(ticket, fileIds);
    if (!result.ok) fail(result.error);
  }
}
