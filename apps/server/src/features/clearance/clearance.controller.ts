import { Hono } from "hono";
import { setCookie } from "hono/cookie";

import type { AppEnv } from "../../config/env";
import { createBotCheck } from "../../modules/bot-check";
import { ApiErrorCode, ClearanceRequest, routes } from "../../shared/contract";
import { fail } from "../../shared/error";
import { log } from "../../shared/log";
import { CLEARANCE_COOKIE, CLEARANCE_SECONDS } from "../../shared/middleware/clearance";
import { identifyClient } from "../../shared/middleware/client";
import { rateLimit } from "../../shared/middleware/rate-limit";
import { responseSuccess } from "../../shared/response";
import { signClearance } from "../../shared/token";
import { clientIp } from "../../shared/util/network";
import { readJson } from "../../shared/util/request";

export const clearanceRoutes = new Hono<AppEnv>();

clearanceRoutes.post(routes.clearance(), identifyClient, rateLimit("access"), async (c) => {
  const { token } = await readJson(c, ClearanceRequest);
  const passed = await createBotCheck(c.env).verify(token, clientIp(c.req.raw.headers));
  if (!passed) {
    log.warn("clearance.refused");
    fail(ApiErrorCode.clearanceRequired);
  }

  const expiresAt = Date.now() + CLEARANCE_SECONDS * 1000;
  const clearance = await signClearance(c.env.SIGNING_KEY, expiresAt, c.get("ipHash"));
  setCookie(c, CLEARANCE_COOKIE, clearance, {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/",
    maxAge: CLEARANCE_SECONDS,
  });
  return responseSuccess(c);
});
