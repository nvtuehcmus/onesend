import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../env";
import { hashIp } from "../shared/token";
import { clientIp, networkOf } from "../shared/util/network";

/**
 * Identifies the caller for limits and for abuse handling by a keyed hash of
 * its network (see `networkOf`). The address itself goes no further than this gate.
 */
export const identifyClient = createMiddleware<AppEnv>(async (c, next) => {
  const ip = clientIp(c.req.raw.headers) ?? "unknown";
  c.set("ipHash", await hashIp(c.env.IP_HASH_KEY, networkOf(ip)));
  await next();
});
