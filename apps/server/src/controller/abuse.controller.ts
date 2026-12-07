import { ReportRequest, routes } from "@onesend/shared/contract";
import { Hono } from "hono";

import type { AppEnv } from "../env";
import { requireClearance } from "../middleware/clearance";
import { identifyClient } from "../middleware/client";
import { rateLimit } from "../middleware/rate-limit";
import { readJson } from "./util/request";
import { AbuseService } from "../service/abuse.service";
import { responseSuccess } from "../shared/response";

export const abuseRoutes = new Hono<AppEnv>();

// The answer is the same whether or not the code names a session and whether
// or not the report was verified: a report must not work as a probe.
abuseRoutes.post(
  routes.reports(),
  identifyClient,
  rateLimit("report"),
  requireClearance,
  async (c) => {
    const body = await readJson(c, ReportRequest);
    await new AbuseService(c.env).report(body, c.get("ipHash"));
    return responseSuccess(c);
  },
);
