import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../../config/env";
import type { RateLimitName } from "../../modules/rate-limit";
import { createRateLimiter } from "../../modules/rate-limit";
import { ApiErrorCode } from "../contract";
import { fail } from "../error";

export function rateLimit(name: RateLimitName) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const allowed = await createRateLimiter(c.env, name).allow(c.get("ipHash"));
    if (!allowed) fail(ApiErrorCode.rateLimited);
    await next();
  });
}
