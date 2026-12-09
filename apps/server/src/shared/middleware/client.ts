import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../../config/env";
import { hashIp } from "../token";
import { clientIp, networkOf } from "../util/network";

export const identifyClient = createMiddleware<AppEnv>(async (c, next) => {
  const ip = clientIp(c.req.raw.headers) ?? "unknown";
  c.set("ipHash", await hashIp(c.env.IP_HASH_KEY, networkOf(ip)));
  await next();
});
