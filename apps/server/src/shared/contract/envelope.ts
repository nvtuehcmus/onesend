import { z } from "./zod";

export const ApiMeta = z.object({
  requestId: z.string(),
  timestamp: z.string(),
});
export type ApiMeta = z.infer<typeof ApiMeta>;

export const ApiErrorBody = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
  retryable: z.boolean().optional(),
  retryAfter: z.number().int().positive().optional(),
});
export type ApiErrorBody = z.infer<typeof ApiErrorBody>;

export const ApiFailure = z.object({
  success: z.literal(false),
  error: ApiErrorBody,
  meta: ApiMeta,
});
export type ApiFailure = z.infer<typeof ApiFailure>;

export function apiSuccess<T extends z.ZodType>(data: T) {
  return z.object({ success: z.literal(true), data, meta: ApiMeta });
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta: ApiMeta;
}
