import { createBotCheck } from "../shared/provider/bot-check";
import { ApiErrorCode, ClearanceRequest, routes } from "@onesend/shared/contract";
import { Hono } from "hono";
import { setCookie } from "hono/cookie";

import type { AppEnv } from "../env";
import { CLEARANCE_COOKIE, CLEARANCE_SECONDS } from "../middleware/clearance";
import { identifyClient } from "../middleware/client";
import { clientIp } from "../shared/util/network";
import { rateLimit } from "../middleware/rate-limit";
import { fail } from "../shared/error";
import { readJson } from "./util/request";
import { signClearance } from "../shared/token";
import { responseSuccess } from "../shared/response";

/**
 * Exchanges a bot-check token for a clearance cookie. Called by the app, with
 * the token the check page (on its own origin) handed it.
 */
export const clearanceRoutes = new Hono<AppEnv>();

clearanceRoutes.post(routes.clearance(), identifyClient, rateLimit("access"), async (c) => {
  const { token } = await readJson(c, ClearanceRequest);
  const passed = await createBotCheck(c.env).verify(token, clientIp(c.req.raw.headers));
  if (!passed) fail(ApiErrorCode.clearanceRequired);

  const expiresAt = Date.now() + CLEARANCE_SECONDS * 1000;
  const clearance = await signClearance(c.env.SIGNING_KEY, expiresAt, c.get("ipHash"));
  setCookie(c, CLEARANCE_COOKIE, clearance, {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/api",
    maxAge: CLEARANCE_SECONDS,
  });
  return responseSuccess(c);
});
