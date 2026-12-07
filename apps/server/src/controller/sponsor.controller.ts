import { ApiErrorCode, routePatterns } from "@onesend/shared/contract";
import { Hono } from "hono";

import type { AppEnv } from "../env";
import { identifyClient } from "../middleware/client";
import { rateLimit } from "../middleware/rate-limit";
import { fail } from "../shared/error";
import { responseBytes } from "../shared/response";
import { SponsorService } from "../service/sponsor.service";

export const sponsorRoutes = new Hono<AppEnv>();

// The logo is sent by this origin, so the sponsor learns nothing from a page
// that shows it. Opened on its own, the response is a document with no rights:
// it runs nothing and loads nothing. Like every API response it is not cached
// (see app.ts), so each page that shows it asks once, and that is one view.
// The rate limit keeps a script from inflating the count without end.
sponsorRoutes.get(routePatterns.sponsorLogo, identifyClient, rateLimit("read"), async (c) => {
  const logo = await new SponsorService(c.env).logo(c.req.param("sponsorId") ?? "");
  if (!logo) fail(ApiErrorCode.notFound);
  return responseBytes(logo.bytes, {
    "content-type": logo.type,
    "content-security-policy": "default-src 'none'; sandbox",
  });
});
