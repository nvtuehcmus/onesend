import { createBotCheck } from "../shared/provider/bot-check";
import { ApiErrorCode } from "@onesend/shared/contract";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../env";
import { fail } from "../shared/error";
import { isClearanceValid } from "../shared/token";

export const CLEARANCE_COOKIE = "onesend_clearance";
export const CLEARANCE_SECONDS = 3600;

/**
 * Lets a request through only after the caller passed the bot check. Requires
 * `identifyClient`: a clearance is valid only from the network it was earned on.
 *
 * The check runs on a page of its own origin (apps/check), framed by the app.
 * It hands its token to the app, which exchanges it for a signed, HttpOnly
 * cookie. The widget's third-party script never runs on the app's origin, so
 * it can reach nothing the app stores.
 */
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
