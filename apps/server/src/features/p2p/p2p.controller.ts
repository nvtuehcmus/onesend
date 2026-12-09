import { Hono } from "hono";

import type { AppEnv } from "../../config/env";
import { routePatterns } from "../../shared/contract";
import { identifyClient } from "../../shared/middleware/client";
import { rateLimit } from "../../shared/middleware/rate-limit";
import { P2pService } from "./p2p.service";

export const p2pRoutes = new Hono<AppEnv>();

p2pRoutes.get(routePatterns.p2pLive, identifyClient, rateLimit("live"), (c) => {
  return new P2pService(c.env).live(c.req.raw, c.get("ipHash"));
});
