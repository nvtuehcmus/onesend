import { routePatterns } from "@onesend/shared/contract";
import { Hono } from "hono";

import type { AppEnv } from "../env";
import { identifyClient } from "../middleware/client";
import { rateLimit } from "../middleware/rate-limit";
import { P2pService } from "../service/p2p.service";

export const p2pRoutes = new Hono<AppEnv>();

p2pRoutes.get(routePatterns.p2pLive, identifyClient, rateLimit("live"), (c) => {
  return new P2pService(c.env).live(c.req.raw, c.get("ipHash"));
});
