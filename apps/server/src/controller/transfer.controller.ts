import {
  ApiErrorCode,
  DeclareFileRequest,
  DeleteFilesRequest,
  GRANT_HEADER,
  PeerId,
  routePatterns,
} from "@onesend/shared/contract";
import { MAX_SEALED_THUMB_BYTES } from "@onesend/shared/protocol";
import { Hono } from "hono";

import type { AppEnv } from "../env";
import { identifyClient } from "../middleware/client";
import { requireCode, requireTicket } from "../middleware/ticket";
import { chunkIndex, fileId, sessionCode } from "../shared/util/params";
import { fail } from "../shared/error";
import { readBytes, readJson } from "./util/request";
import { TransferService } from "../service/transfer.service";
import { responseBytes, responseSuccess } from "../shared/response";

/** Routes for declaring files and moving their sealed chunks. */
export const transferRoutes = new Hono<AppEnv>();

// The caller's network is identified for the free daily allowance (see `declareFile`).
transferRoutes.post(routePatterns.files, requireCode, requireTicket, identifyClient, async (c) => {
  const body = await readJson(c, DeclareFileRequest);
  const service = new TransferService(c.env);
  return responseSuccess(
    c,
    await service.declare(sessionCode(c), c.get("ticket"), body, c.get("ipHash")),
    { isCreated: true },
  );
});

transferRoutes.post(routePatterns.grant, requireCode, requireTicket, async (c) => {
  const service = new TransferService(c.env);
  return responseSuccess(c, await service.refreshGrant(sessionCode(c), c.get("ticket"), fileId(c)));
});

transferRoutes.get(routePatterns.upload, requireCode, requireTicket, async (c) => {
  const service = new TransferService(c.env);
  return responseSuccess(c, await service.uploadStatus(sessionCode(c), c.get("ticket"), fileId(c)));
});

transferRoutes.delete(routePatterns.file, requireCode, requireTicket, async (c) => {
  await new TransferService(c.env).deleteFile(sessionCode(c), c.get("ticket"), fileId(c));
  return responseSuccess(c);
});

transferRoutes.post(routePatterns.deleteFiles, requireCode, requireTicket, async (c) => {
  const { fileIds } = await readJson(c, DeleteFilesRequest);
  await new TransferService(c.env).deleteFiles(sessionCode(c), c.get("ticket"), fileIds);
  return responseSuccess(c);
});

// Uploading a chunk needs a grant, not a ticket: the grant is what the Worker
// can check without waking the session object.
transferRoutes.put(routePatterns.chunk, requireCode, async (c) => {
  await new TransferService(c.env).putChunk({
    code: sessionCode(c),
    fileId: fileId(c),
    index: chunkIndex(c),
    grant: c.req.header(GRANT_HEADER),
    contentLength: c.req.header("content-length"),
    body: c.req.raw.body,
    keepAlive: (work) => c.executionCtx.waitUntil(work),
  });
  return responseSuccess(c);
});

transferRoutes.get(routePatterns.chunk, requireCode, requireTicket, async (c) => {
  const service = new TransferService(c.env);
  const blob = await service.getChunk(sessionCode(c), c.get("ticket"), fileId(c), chunkIndex(c));
  return responseBytes(blob.body, {
    "content-type": "application/octet-stream",
    "content-length": String(blob.size),
  });
});

// A thumbnail goes up under its file's grant, as the chunks do, and is read without a download.
transferRoutes.put(routePatterns.thumb, requireCode, async (c) => {
  await new TransferService(c.env).putThumb({
    code: sessionCode(c),
    fileId: fileId(c),
    grant: c.req.header(GRANT_HEADER),
    read: () => readBytes(c, MAX_SEALED_THUMB_BYTES),
  });
  return responseSuccess(c);
});

transferRoutes.get(routePatterns.thumb, requireCode, requireTicket, async (c) => {
  const service = new TransferService(c.env);
  const blob = await service.getThumb(sessionCode(c), c.get("ticket"), fileId(c));
  return responseBytes(blob.body, {
    "content-type": "application/octet-stream",
    "content-length": String(blob.size),
  });
});

// A download is registered before its first chunk and reported when it ends.
transferRoutes.post(routePatterns.download, requireCode, requireTicket, async (c) => {
  await new TransferService(c.env).startDownload(sessionCode(c), c.get("ticket"), fileId(c));
  return responseSuccess(c);
});

transferRoutes.get(routePatterns.source, requireCode, requireTicket, async (c) => {
  const peerId = PeerId.safeParse(c.req.param("peerId"));
  if (!peerId.success) fail(ApiErrorCode.badRequest);
  const service = new TransferService(c.env);
  return responseSuccess(
    c,
    await service.isUploaderPeer(sessionCode(c), c.get("ticket"), fileId(c), peerId.data),
  );
});

transferRoutes.delete(routePatterns.download, requireCode, requireTicket, async (c) => {
  await new TransferService(c.env).completeDownload(sessionCode(c), c.get("ticket"), fileId(c));
  return responseSuccess(c);
});
