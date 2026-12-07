import {
  CreateSessionRequest,
  JoinRequest,
  PASS_HEADER,
  ReplaceSlotRequest,
  routePatterns,
  routes,
  UpdateSessionRequest,
} from "@onesend/shared/contract";
import { Hono } from "hono";

import type { AppEnv } from "../env";
import { requireClearance } from "../middleware/clearance";
import { identifyClient } from "../middleware/client";
import { rateLimit } from "../middleware/rate-limit";
import { requireCode, requireTicket } from "../middleware/ticket";
import { bearerToken, sessionCode } from "../shared/util/params";
import { readJson } from "./util/request";
import { SessionService } from "../service/session.service";
import { responseSuccess } from "../shared/response";

/** Routes for creating, entering and controlling a session. Each route names the gates it passes. */
export const sessionRoutes = new Hono<AppEnv>();

sessionRoutes.get(routes.config(), identifyClient, rateLimit("read"), async (c) => {
  // The country decides whether the app asks before measuring (service/consent.policy.ts).
  const cf = c.req.raw.cf as IncomingRequestCfProperties | undefined;
  const country = cf?.country ?? null;
  return responseSuccess(c, await new SessionService(c.env).publicConfig(country));
});

sessionRoutes.post(
  routes.sessions(),
  identifyClient,
  rateLimit("create"),
  requireClearance,
  async (c) => {
    const body = await readJson(c, CreateSessionRequest);
    const passToken = c.req.header(PASS_HEADER) ?? null;
    return responseSuccess(
      c,
      await new SessionService(c.env).create(body, c.get("ipHash"), passToken),
      { isCreated: true },
    );
  },
);

sessionRoutes.get(
  routePatterns.access,
  requireCode,
  identifyClient,
  rateLimit("access"),
  async (c) => {
    return responseSuccess(c, await new SessionService(c.env).accessInfo(sessionCode(c)));
  },
);

sessionRoutes.post(
  routePatterns.join,
  requireCode,
  identifyClient,
  rateLimit("access"),
  requireClearance,
  async (c) => {
    const body = await readJson(c, JoinRequest);
    const service = new SessionService(c.env);
    // A device that has been in the session sends the ticket it still holds.
    return responseSuccess(
      c,
      await service.join(sessionCode(c), body, c.get("ipHash"), bearerToken(c)),
    );
  },
);

sessionRoutes.get(routePatterns.events, requireCode, (c) => {
  return new SessionService(c.env).events(sessionCode(c), c.req.raw);
});

sessionRoutes.get(routePatterns.session, requireCode, requireTicket, async (c) => {
  return responseSuccess(c, await new SessionService(c.env).view(sessionCode(c), c.get("ticket")));
});

sessionRoutes.post(routePatterns.lock, requireCode, requireTicket, async (c) => {
  await new SessionService(c.env).lock(sessionCode(c), c.get("ticket"));
  return responseSuccess(c);
});

sessionRoutes.post(routePatterns.unlock, requireCode, requireTicket, async (c) => {
  await new SessionService(c.env).unlock(sessionCode(c), c.get("ticket"));
  return responseSuccess(c);
});

sessionRoutes.patch(routePatterns.session, requireCode, requireTicket, async (c) => {
  const body = await readJson(c, UpdateSessionRequest);
  await new SessionService(c.env).update(sessionCode(c), c.get("ticket"), body);
  return responseSuccess(c);
});

sessionRoutes.get(routePatterns.slot, requireCode, requireTicket, async (c) => {
  return responseSuccess(c, await new SessionService(c.env).slot(sessionCode(c), c.get("ticket")));
});

sessionRoutes.put(routePatterns.slot, requireCode, requireTicket, async (c) => {
  const body = await readJson(c, ReplaceSlotRequest);
  await new SessionService(c.env).replaceSlot(sessionCode(c), c.get("ticket"), body);
  return responseSuccess(c);
});

sessionRoutes.delete(routePatterns.session, requireCode, requireTicket, async (c) => {
  await new SessionService(c.env).destroy(sessionCode(c), c.get("ticket"));
  return responseSuccess(c);
});
