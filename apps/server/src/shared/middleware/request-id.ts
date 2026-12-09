import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../../config/env";

const GIVEN_ID = /^[A-Za-z0-9._-]{8,64}$/;

export const requestId = createMiddleware<AppEnv>(async (c, next) => {
  const given = c.req.header("x-request-id");
  let id: string;
  if (given && GIVEN_ID.test(given)) id = given;
  else id = crypto.randomUUID();
  c.set("requestId", id);
  await next();
  if (c.res.status !== 101) c.header("x-request-id", id);
});
