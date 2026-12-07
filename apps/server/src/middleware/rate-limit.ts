import type { RateLimitName } from "../shared/provider/rate-limit";
import { createRateLimiter } from "../shared/provider/rate-limit";
import { ApiErrorCode } from "@onesend/shared/contract";
import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../env";
import { fail } from "../shared/error";

/**
 * Coarse per-client limit for anonymous routes. Requires `identifyClient`.
 * Exact limits (wrong-password lockout) are the session object's job.
 */
export function rateLimit(name: RateLimitName) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const allowed = await createRateLimiter(c.env, name).allow(c.get("ipHash"));
    if (!allowed) fail(ApiErrorCode.rateLimited);
    await next();
  });
}
