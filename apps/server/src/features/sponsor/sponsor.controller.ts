import { Hono } from "hono";

import type { AppEnv } from "../../config/env";
import { ApiErrorCode, routePatterns } from "../../shared/contract";
import { fail } from "../../shared/error";
import { identifyClient } from "../../shared/middleware/client";
import { rateLimit } from "../../shared/middleware/rate-limit";
import { responseBytes } from "../../shared/response";
import { SponsorService } from "./sponsor.service";

export const sponsorRoutes = new Hono<AppEnv>();

sponsorRoutes.get(routePatterns.sponsorLogo, identifyClient, rateLimit("read"), async (c) => {
  const logo = await new SponsorService(c.env).logo(c.req.param("sponsorId") ?? "");
  if (!logo) fail(ApiErrorCode.notFound);
  return responseBytes(logo.bytes, {
    "content-type": logo.type,
    "content-security-policy": "default-src 'none'; sandbox",
  });
});
