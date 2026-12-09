import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../../config/env";
import { ApiErrorCode } from "../contract";
import { fail } from "../error";
import { isTicketFor } from "../token";
import { bearerToken, sessionCode } from "../util/params";

export const requireCode = createMiddleware<AppEnv>(async (c, next) => {
  sessionCode(c);
  await next();
});

export const requireTicket = createMiddleware<AppEnv>(async (c, next) => {
  const ticket = bearerToken(c) ?? "";
  const code = c.req.param("code") ?? "";
  if (!ticket || !(await isTicketFor(c.env.SIGNING_KEY, code, ticket))) {
    fail(ApiErrorCode.ticketInvalid);
  }
  c.set("ticket", ticket);
  await next();
});
