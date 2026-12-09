import type { Context } from "hono";

import type { AppEnv } from "../../config/env";
import type { ApiFailure, ApiSuccess } from "../contract";
import { ApiErrorCode } from "../contract";
import { apiError, LogError } from "../error";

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

export function responseSuccess<T>(
  c: AppContext,
  data: T = {} as T,
  options: { isCreated?: boolean } = {},
): Response {
  let status: 200 | 201 = 200;
  if (options.isCreated) status = 201;
  return c.json(successBody(data, c.get("requestId")), status);
}

export function responseError(c: AppContext, error: unknown): Response {
  let failure: LogError;
  if (error instanceof LogError) failure = error;
  else failure = apiError(ApiErrorCode.internal);
  return c.json(failureBody(failure, c.get("requestId")), failure.status);
}

export function responseNoticeTaken(c: AppContext): Response {
  return c.json({ success: true });
}

export function responseBytes(
  body: ReadableStream | Uint8Array,
  headers: Record<string, string>,
): Response {
  return new Response(body, { status: 200, headers });
}
