import { ApiErrorCode } from "@onesend/shared/contract";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * Errors, as in StepX. A failure is thrown as a `LogError`, and
 * `appErrorHandler` (handler.ts) turns it into the failure envelope. Its kind
 * says whose fault it is and gives the HTTP status; a code that needs a status
 * the kinds lack (400, 409, 413, 429…) names its own.
 */
export type LogErrorKind =
  "LOGIC" | "INTEGRATION" | "AUTHENTICATION" | "AUTHORISATION" | "INTERNAL" | "NOT_FOUND";

export const STATUS_BY_KIND: Record<LogErrorKind, ContentfulStatusCode> = {
  LOGIC: 422,
  INTEGRATION: 500,
  AUTHENTICATION: 401,
  AUTHORISATION: 403,
  INTERNAL: 500,
  NOT_FOUND: 404,
};

export class LogError extends Error {
  override readonly name: LogErrorKind;
  readonly status: ContentfulStatusCode;
  readonly code: string;
  /** For the server's log only; never sent to the client. */
  readonly fields?: unknown;
  /** Sent to the client when set: whether the same request may succeed later. */
  retryable?: boolean;
  /** Sent to the client when set, and as `Retry-After`: seconds before it may. */
  retryAfter?: number;

  constructor(
    kind: LogErrorKind,
    code: string,
    message?: string,
    fields?: unknown,
    statusOverride?: ContentfulStatusCode,
  ) {
    super(message ?? code);
    this.name = kind;
    this.code = code;
    this.status = statusOverride ?? STATUS_BY_KIND[kind];
    this.fields = fields;
  }
}

interface CodeRule {
  kind: LogErrorKind;
  status: ContentfulStatusCode;
  message: string;
}

/** Every code of the API with its kind, status and message: one table, so a code never has two. */
const RULES: Record<ApiErrorCode, CodeRule> = {
  [ApiErrorCode.badRequest]: {
    kind: "LOGIC",
    status: 400,
    message: "The request does not match the API.",
  },
  [ApiErrorCode.invalidBody]: {
    kind: "LOGIC",
    status: 400,
    message: "The request body is not valid JSON.",
  },
  [ApiErrorCode.validationFailed]: {
    kind: "LOGIC",
    status: 422,
    message: "Request validation failed.",
  },
  [ApiErrorCode.accessDenied]: {
    kind: "AUTHENTICATION",
    status: 401,
    message: "The session could not be entered.",
  },
  [ApiErrorCode.ticketInvalid]: {
    kind: "AUTHENTICATION",
    status: 401,
    message: "The ticket is not valid for this session.",
  },
  [ApiErrorCode.enterAgain]: {
    kind: "AUTHENTICATION",
    status: 401,
    message: "The session has a new password: it must be entered again.",
  },
  [ApiErrorCode.sessionLocked]: { kind: "LOGIC", status: 423, message: "The session is locked." },
  [ApiErrorCode.ownerOnly]: {
    kind: "AUTHORISATION",
    status: 403,
    message: "Only the session's owner may do this.",
  },
  [ApiErrorCode.limitDevices]: {
    kind: "LOGIC",
    status: 403,
    message: "The session has no room for another device.",
  },
  [ApiErrorCode.limitFiles]: {
    kind: "LOGIC",
    status: 403,
    message: "The session has no room for another file.",
  },
  [ApiErrorCode.limitBytes]: {
    kind: "LOGIC",
    status: 403,
    message: "The session has no room for this file.",
  },
  [ApiErrorCode.limitPassBytes]: {
    kind: "LOGIC",
    status: 403,
    message: "The key has no space left for this file.",
  },
  [ApiErrorCode.limitDownloads]: {
    kind: "LOGIC",
    status: 403,
    message: "The file may not be downloaded again.",
  },
  [ApiErrorCode.limitFreeDaily]: {
    kind: "LOGIC",
    status: 429,
    message: "Sessions without a key have used today's allowance.",
  },
  [ApiErrorCode.limitFreeNetwork]: {
    kind: "LOGIC",
    status: 429,
    message: "This network has used today's free allowance.",
  },
  [ApiErrorCode.limitSessionsDaily]: {
    kind: "LOGIC",
    status: 429,
    message: "This network has created all the sessions it may in 24 hours.",
  },
  [ApiErrorCode.passUnpaid]: {
    kind: "LOGIC",
    status: 402,
    message: "The key has not been paid for.",
  },
  [ApiErrorCode.passExpired]: {
    kind: "AUTHORISATION",
    status: 403,
    message: "The key has run out.",
  },
  [ApiErrorCode.notFound]: { kind: "NOT_FOUND", status: 404, message: "Not found." },
  [ApiErrorCode.grantInvalid]: {
    kind: "AUTHORISATION",
    status: 403,
    message: "The upload grant is not valid.",
  },
  [ApiErrorCode.chunkRejected]: { kind: "LOGIC", status: 409, message: "The chunk was refused." },
  [ApiErrorCode.lengthRequired]: {
    kind: "LOGIC",
    status: 411,
    message: "A chunk must state its length.",
  },
  [ApiErrorCode.noteFull]: { kind: "LOGIC", status: 409, message: "The text's log is full." },
  [ApiErrorCode.noteStale]: {
    kind: "LOGIC",
    status: 409,
    message: "The text changed in the meantime.",
  },
  [ApiErrorCode.payloadTooLarge]: {
    kind: "LOGIC",
    status: 413,
    message: "The request body is too large.",
  },
  [ApiErrorCode.rateLimited]: { kind: "LOGIC", status: 429, message: "Too many requests." },
  [ApiErrorCode.entryBlocked]: {
    kind: "LOGIC",
    status: 429,
    message: "Too many failed attempts to enter a session from this network.",
  },
  [ApiErrorCode.clearanceRequired]: {
    kind: "AUTHORISATION",
    status: 403,
    message: "The bot check must be passed first.",
  },
  [ApiErrorCode.unavailable]: { kind: "INTEGRATION", status: 503, message: "The service is busy." },
  [ApiErrorCode.internal]: { kind: "INTERNAL", status: 500, message: "Internal Server Error" },
};

/** The `LogError` for one of the API's codes. */
export function apiError(code: ApiErrorCode, fields?: unknown): LogError {
  const rule = RULES[code];
  const error = new LogError(rule.kind, code, rule.message, fields, rule.status);
  if (code === ApiErrorCode.rateLimited || code === ApiErrorCode.unavailable)
    error.retryable = true;
  return error;
}

/** Ends the request with one of the API's codes. */
export function fail(code: ApiErrorCode, fields?: unknown): never {
  throw apiError(code, fields);
}

/**
 * Ends the request with one of the API's codes, telling the client how long
 * to wait before the same request may succeed (in whole seconds, at least 1).
 */
export function failRetryAfter(code: ApiErrorCode, waitMs: number): never {
  const error = apiError(code);
  error.retryable = true;
  error.retryAfter = Math.max(1, Math.ceil(waitMs / 1000));
  throw error;
}
