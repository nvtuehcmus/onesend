import { routePatterns } from "@onesend/shared/contract";
import { MAX_SEALED_NOTE_BYTES } from "@onesend/shared/protocol";
import { Hono } from "hono";

import type { AppEnv } from "../env";
import { requireCode, requireTicket } from "../middleware/ticket";
import { covers, sessionCode } from "../shared/util/params";
import { readBytes } from "./util/request";
import { NoteService } from "../service/note.service";
import { responseSuccess } from "../shared/response";

/**
 * Routes of the shared note. Bodies are sealed note messages; the server
 * stores and relays them without being able to read them.
 */
export const noteRoutes = new Hono<AppEnv>();

noteRoutes.get(routePatterns.note, requireCode, requireTicket, async (c) => {
  return responseSuccess(c, await new NoteService(c.env).read(sessionCode(c), c.get("ticket")));
});

noteRoutes.post(routePatterns.note, requireCode, requireTicket, async (c) => {
  const data = await readBytes(c, MAX_SEALED_NOTE_BYTES);
  const service = new NoteService(c.env);
  return responseSuccess(
    c,
    await service.write(sessionCode(c), c.get("ticket"), { kind: "update", covers: 0 }, data),
    { isCreated: true },
  );
});

noteRoutes.post(routePatterns.noteSnapshot, requireCode, requireTicket, async (c) => {
  const write = { kind: "snapshot" as const, covers: covers(c) };
  const data = await readBytes(c, MAX_SEALED_NOTE_BYTES);
  return responseSuccess(
    c,
    await new NoteService(c.env).write(sessionCode(c), c.get("ticket"), write, data),
    { isCreated: true },
  );
});
