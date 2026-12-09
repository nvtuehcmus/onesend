import { Hono } from "hono";

import type { AppEnv } from "../../config/env";
import { ReportRequest, routes } from "../../shared/contract";
import { requireClearance } from "../../shared/middleware/clearance";
import { identifyClient } from "../../shared/middleware/client";
import { rateLimit } from "../../shared/middleware/rate-limit";
import { responseSuccess } from "../../shared/response";
import { readJson } from "../../shared/util/request";
import { AbuseService } from "./abuse.service";

export const abuseRoutes = new Hono<AppEnv>();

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
