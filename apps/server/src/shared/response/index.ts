import type { ApiFailure, ApiSuccess } from "@onesend/shared/contract";
import { ApiErrorCode } from "@onesend/shared/contract";
import type { Context } from "hono";

import type { AppEnv } from "../../env";
import { apiError, LogError } from "../error";

/**
 * Answers, as in StepX. Every JSON answer goes out in the envelope of
 * `@onesend/shared/contract` (envelope.ts), and it is built here and nowhere
 * else: a controller returns `responseSuccess(c, data)`, and refuses by
 * throwing a `LogError` (or calling `fail`), which `appErrorHandler` answers.
 */

type AppContext = Context<AppEnv>;

function meta(requestId: string) {
  return { requestId, timestamp: new Date().toISOString() };
}

export function successBody<T>(data: T, requestId: string): ApiSuccess<T> {
  return { success: true, data, meta: meta(requestId) };
}

export function failureBody(error: LogError, requestId: string): ApiFailure {
  const body: ApiFailure = {
    success: false,
    error: { code: error.code, message: error.message },
    meta: meta(requestId),
  };
  if (error.retryable !== undefined) body.error.retryable = error.retryable;
  if (error.retryAfter !== undefined) body.error.retryAfter = error.retryAfter;
  return body;
}

/** A successful JSON answer: 200, or 201 for something created. */
export function responseSuccess<T>(
  c: AppContext,
  data: T = {} as T,
  options: { isCreated?: boolean } = {},
): Response {
  let status: 200 | 201 = 200;
  if (options.isCreated) status = 201;
  return c.json(successBody(data, c.get("requestId")), status);
}

/** A refusal answered on the spot, for a `catch` that must do more than rethrow. */
export function responseError(c: AppContext, error: unknown): Response {
  let failure: LogError;
  if (error instanceof LogError) failure = error;
  else failure = apiError(ApiErrorCode.internal);
  return c.json(failureBody(failure, c.get("requestId")), failure.status);
}

/**
 * A payment provider's notice, taken: the exact answer the provider counts as
 * received, outside the envelope. SePay accepts only `{"success": true}`;
 * anything else it treats as a failure and sends the notice again.
 */
export function responseNoticeTaken(c: AppContext): Response {
  return c.json({ success: true });
}

/** Bytes, not JSON (a sealed chunk, a sponsor's logo): sent as they are, without the envelope. */
export function responseBytes(
  body: ReadableStream | Uint8Array,
  headers: Record<string, string>,
): Response {
  return new Response(body, { status: 200, headers });
}
