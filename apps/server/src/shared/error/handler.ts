import { ApiErrorCode } from "@onesend/shared/contract";
import type { Context } from "hono";

import type { AppEnv } from "../../env";
import { errorMessage, log } from "../log";
import { failureBody } from "../response";
import { apiError, LogError } from ".";

/**
 * Turns whatever a route throws into the failure envelope, as StepX's
 * `appErrorHandler` does. A `LogError` answers with its code, status and
 * message. Anything else is the server's own fault: it is logged and answers
 * 500 `INTERNAL_ERROR`. The log names the route's pattern, never its path,
 * which would carry a session's code.
 */
export function appErrorHandler(error: Error, c: Context<AppEnv>): Response {
  const requestId = c.get("requestId");
  let known: LogError | null = null;
  if (error instanceof LogError) known = error;
  const answer = known ?? apiError(ApiErrorCode.internal);
  if (answer.status >= 500) {
    let cause: unknown = error;
    if (known) cause = known.cause ?? known;
    log.error("request.failed", {
      requestId,
      method: c.req.method,
      route: c.req.routePath,
      code: answer.code,
      error: errorMessage(cause),
    });
  }
  if (answer.retryAfter !== undefined) c.header("Retry-After", String(answer.retryAfter));
  return c.json(failureBody(answer, requestId), answer.status);
}
