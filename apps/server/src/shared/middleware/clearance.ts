import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../../config/env";
import { createBotCheck } from "../../modules/bot-check";
import { ApiErrorCode } from "../contract";
import { fail } from "../error";
import { isClearanceValid } from "../token";

export const CLEARANCE_COOKIE = "__Host-onesend_clearance";
export const CLEARANCE_SECONDS = 3600;

export const requireClearance = createMiddleware<AppEnv>(async (c, next) => {
  if (createBotCheck(c.env).provider !== "none") {
    const cookie = getCookie(c, CLEARANCE_COOKIE);
    const valid =
      cookie !== undefined &&
      (await isClearanceValid(c.env.SIGNING_KEY, cookie, Date.now(), c.get("ipHash")));
    if (!valid) fail(ApiErrorCode.clearanceRequired);
  }
  await next();
});
