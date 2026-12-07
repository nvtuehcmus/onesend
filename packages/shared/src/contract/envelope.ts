import { z } from "./zod";

/**
 * The envelope every JSON answer of the API comes in, as in StepX:
 *
 *   { "success": true,  "data": …, "meta": { "requestId", "timestamp" } }
 *   { "success": false, "error": { "code", "message", "retryable"?, "retryAfter"? }, "meta": … }
 *
 * A chunk's bytes and the event stream (a WebSocket) are not JSON and come
 * without it. `error.code` is one of `ApiErrorCode`.
 */

export const ApiMeta = z.object({
  /** Also sent as the `x-request-id` header; names the request in the server's logs. */
  requestId: z.string(),
  /** When the answer was made, ISO 8601. */
  timestamp: z.string(),
});
export type ApiMeta = z.infer<typeof ApiMeta>;

export const ApiErrorBody = z.object({
  code: z.string(),
  message: z.string(),
  /** Only from a development server: what went wrong, in detail. */
  details: z.unknown().optional(),
  /** Set when trying the same request again later may succeed. */
  retryable: z.boolean().optional(),
  /**
   * Seconds to wait before the same request may succeed, when the server
   * knows. Also sent as the `Retry-After` header.
   */
  retryAfter: z.number().int().positive().optional(),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

export const ApiFailure = z.object({
  success: z.literal(false),
  error: ApiErrorBody,
  meta: ApiMeta,
});
export type ApiFailure = z.infer<typeof ApiFailure>;

/** The schema of a successful answer whose `data` is `data`. */
export function apiSuccess<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), data, meta: ApiMeta });
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta: ApiMeta;
}

export type ApiEnvelope<T> = ApiSuccess<T> | ApiFailure;
