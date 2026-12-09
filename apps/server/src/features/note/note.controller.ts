import { Hono } from "hono";

import type { AppEnv } from "../../config/env";
import { routePatterns } from "../../shared/contract";
import { identifyClient } from "../../shared/middleware/client";
import { rateLimit } from "../../shared/middleware/rate-limit";
import { requireCode, requireTicket } from "../../shared/middleware/ticket";
import { MAX_SEALED_NOTE_BYTES } from "../../shared/protocol";
import { responseSuccess } from "../../shared/response";
import { covers, sessionCode } from "../../shared/util/params";
import { readBytes } from "../../shared/util/request";
import { NoteService } from "./note.service";

export const noteRoutes = new Hono<AppEnv>();

noteRoutes.get(routePatterns.note, requireCode, requireTicket, async (c) => {
  return responseSuccess(c, await new NoteService(c.env).read(sessionCode(c), c.get("ticket")));
});

noteRoutes.post(
  routePatterns.note,
  requireCode,
  requireTicket,
  identifyClient,
  rateLimit("write"),
  async (c) => {
    const data = await readBytes(c, MAX_SEALED_NOTE_BYTES);
    const service = new NoteService(c.env);
    return responseSuccess(
      c,
      await service.write(sessionCode(c), c.get("ticket"), { kind: "update", covers: 0 }, data),
      { isCreated: true },
    );
  },
);

noteRoutes.post(
  routePatterns.noteSnapshot,
  requireCode,
  requireTicket,
  identifyClient,
  rateLimit("write"),
  async (c) => {
    const write = { kind: "snapshot" as const, covers: covers(c) };
    const data = await readBytes(c, MAX_SEALED_NOTE_BYTES);
    return responseSuccess(
      c,
      await new NoteService(c.env).write(sessionCode(c), c.get("ticket"), write, data),
      { isCreated: true },
    );
  },
);
