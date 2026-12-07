import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../env";

/** A request id the caller may choose: short, and only characters safe in a log. */
const GIVEN_ID = /^[A-Za-z0-9._-]{8,64}$/;

/**
 * Names each request, as in StepX: the caller's `x-request-id` when it sent a
 * sane one, a new id otherwise. It goes back as a header and in every
 * answer's `meta`, and names the request in the server's log.
 */
export const requestId = createMiddleware<AppEnv>(async (c, next) => {
  const given = c.req.header("x-request-id");
  let id: string;
  if (given && GIVEN_ID.test(given)) id = given;
  else id = crypto.randomUUID();
  c.set("requestId", id);
  await next();
  if (c.res.status !== 101) c.header("x-request-id", id);
});
