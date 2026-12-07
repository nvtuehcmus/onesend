import { ApiErrorCode } from "@onesend/shared/contract";
import { createMiddleware } from "hono/factory";

import type { AppEnv } from "../env";
import { fail } from "../shared/error";
import { isTicketFor } from "../shared/token";
import { bearerToken, sessionCode } from "../shared/util/params";

/** Refuses a path whose `:code` is not a session code, before anything else looks at it. */
export const requireCode = createMiddleware<AppEnv>(async (c, next) => {
  sessionCode(c);
  await next();
});

/**
 * Requires a device ticket issued for this session code.
 *
 * Only the signature is checked here, without waking the session object, so
 * forged tickets cost nothing. The session object still decides whether the
 * ticket is known, and what its device may do.
 */
export const requireTicket = createMiddleware<AppEnv>(async (c, next) => {
  const ticket = bearerToken(c) ?? "";
  const code = c.req.param("code") ?? "";
  if (!ticket || !(await isTicketFor(c.env.SIGNING_KEY, code, ticket))) {
    fail(ApiErrorCode.ticketInvalid);
  }
  c.set("ticket", ticket);
  await next();
});
