import { Hono } from "hono";

import type { AppEnv } from "../../config/env";
import { routePatterns } from "../../shared/contract";
import { identifyClient } from "../../shared/middleware/client";
import { rateLimit } from "../../shared/middleware/rate-limit";
import { StatsService } from "./stats.service";

export const statsRoutes = new Hono<AppEnv>();

statsRoutes.get(routePatterns.statsLive, identifyClient, rateLimit("live"), (c) => {
  return new StatsService(c.env).live(c.req.raw, c.get("ipHash"));
});
