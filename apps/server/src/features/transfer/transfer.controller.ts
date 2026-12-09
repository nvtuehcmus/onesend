import { Hono } from "hono";

import type { AppEnv } from "../../config/env";
import {
  ApiErrorCode,
  DeclareFileRequest,
  DeleteFilesRequest,
  GRANT_HEADER,
  PeerId,
  routePatterns,
} from "../../shared/contract";
import { fail } from "../../shared/error";
import { identifyClient } from "../../shared/middleware/client";
import { rateLimit } from "../../shared/middleware/rate-limit";
import { requireCode, requireTicket } from "../../shared/middleware/ticket";
import { MAX_SEALED_THUMB_BYTES } from "../../shared/protocol";
import { responseBytes, responseSuccess } from "../../shared/response";
import { chunkIndex, fileId, sessionCode } from "../../shared/util/params";
import { readBytes, readJson } from "../../shared/util/request";
import { TransferService } from "./transfer.service";

export const transferRoutes = new Hono<AppEnv>();

transferRoutes.post(
  routePatterns.files,
  requireCode,
  requireTicket,
  identifyClient,
  rateLimit("write"),
  async (c) => {
    const body = await readJson(c, DeclareFileRequest);
    const service = new TransferService(c.env);
    return responseSuccess(
      c,
      await service.declare(sessionCode(c), c.get("ticket"), body, c.get("ipHash")),
      { isCreated: true },
    );
  },
);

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

transferRoutes.put(
  routePatterns.chunk,
  requireCode,
  identifyClient,
  rateLimit("write"),
  async (c) => {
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
  },
);

transferRoutes.get(routePatterns.chunk, requireCode, requireTicket, async (c) => {
  const service = new TransferService(c.env);
  const blob = await service.getChunk(sessionCode(c), c.get("ticket"), fileId(c), chunkIndex(c));
  return responseBytes(blob.body, {
    "content-type": "application/octet-stream",
    "content-length": String(blob.size),
  });
});

transferRoutes.put(
  routePatterns.thumb,
  requireCode,
  identifyClient,
  rateLimit("write"),
  async (c) => {
    await new TransferService(c.env).putThumb({
      code: sessionCode(c),
      fileId: fileId(c),
      grant: c.req.header(GRANT_HEADER),
      read: () => readBytes(c, MAX_SEALED_THUMB_BYTES),
    });
    return responseSuccess(c);
  },
);

transferRoutes.get(routePatterns.thumb, requireCode, requireTicket, async (c) => {
  const service = new TransferService(c.env);
  const blob = await service.getThumb(sessionCode(c), c.get("ticket"), fileId(c));
  return responseBytes(blob.body, {
    "content-type": "application/octet-stream",
    "content-length": String(blob.size),
  });
});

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
