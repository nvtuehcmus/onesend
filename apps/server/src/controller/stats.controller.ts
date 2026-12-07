import { routePatterns } from "@onesend/shared/contract";
import { Hono } from "hono";

import type { AppEnv } from "../env";
import { identifyClient } from "../middleware/client";
import { rateLimit } from "../middleware/rate-limit";
import { StatsService } from "../service/stats.service";

export const statsRoutes = new Hono<AppEnv>();

// Every page opens this stream for the counter under it: open pages are
// "online", and a page load counts toward the day's totals. The rate limit and
// the object's per-network cap keep a script from inflating them without end.
statsRoutes.get(routePatterns.statsLive, identifyClient, rateLimit("live"), (c) => {
  return new StatsService(c.env).live(c.req.raw, c.get("ipHash"));
});
