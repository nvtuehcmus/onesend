import type { BlobBody, BlobStore } from "../shared/provider/blob-store";
import { blobKeys, createBlobStore } from "../shared/provider/blob-store";
import type {
  DeclareFileRequest,
  GrantResponse,
  SourceResponse,
  UploadStatusResponse,
} from "@onesend/shared/contract";
import { ApiErrorCode } from "@onesend/shared/contract";
import { CHUNK_OVERHEAD_BYTES } from "@onesend/shared/protocol";

import { fail } from "../shared/error";
import type { GrantClaims } from "../shared/token";
import { signGrant, verifyGrant } from "../shared/token";
import type { UploadClaims } from "./session.types";

/**
 * Moves sealed chunks between a device and the blob store. Bodies are piped
 * through as streams and never held in memory; the session object is asked
 * whether each chunk may be kept or read.
 */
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
      expiresAt,
    });
    return { grant, grantExpiresAt: expiresAt };
  }

  /**
   * Adds a file to the session and returns the grant to upload its chunks.
   * `network` is the caller's keyed network hash, for the free daily allowance.
   */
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

  /** A fresh grant for an upload that outlives the previous one. */
  async refreshGrant(code: string, ticket: string, fileId: string): Promise<GrantResponse> {
    const result = await this.object(code).uploadClaims(ticket, fileId);
    if (!result.ok) fail(result.error);
    return this.grant(result.claims);
  }

  /** What an upload grant allows for this file; refuses one that is missing, forged, over, or another file's. */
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

  /**
   * Stores one sealed chunk.
   *
   * The grant is checked here, without asking the session object, so the body
   * starts flowing to the blob store at once. The session object is told
   * afterwards; if it refuses the chunk (the session ended while the chunk was
   * in flight, for example), the blob is deleted again, unless that index was
   * committed before: the blob is then the committed chunk, sent again.
   *
   * Once the body is stored, telling the session object and cleaning up are
   * handed to `keepAlive`, so a client that disconnects at that moment cannot
   * leave a stored chunk that nothing accounts for.
   */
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
    if (length > claims.maxBytes) fail(ApiErrorCode.payloadTooLarge);
    if (!input.body) fail(ApiErrorCode.badRequest);

    const key = blobKeys.chunk(claims.uid, input.fileId, input.index);
    let stored: number;
    try {
      stored = await this.blobs.putStream(key, input.body);
    } catch {
      // The body ended early or did not match its declared length.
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

  /** Opens one sealed chunk for a device the session object lets read it. */
  async getChunk(code: string, ticket: string, fileId: string, index: number): Promise<BlobBody> {
    const result = await this.object(code).chunkKey(ticket, fileId, index);
    if (!result.ok) fail(result.error);
    const blob = await this.blobs.get(result.key);
    if (!blob) fail(ApiErrorCode.notFound);
    return blob;
  }

  /**
   * Stores a file's sealed thumbnail, under the file's upload grant. `read`
   * reads the body, which is small: it is called once the grant has been checked.
   */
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

  /** Opens a file's sealed thumbnail for a device of the session. */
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
