import type { Context } from "hono";

import type { AppEnv } from "../../config/env";
import { ApiErrorCode } from "../contract";
import { errorMessage, log } from "../log";
import { failureBody } from "../response";
import { apiError, LogError } from ".";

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
