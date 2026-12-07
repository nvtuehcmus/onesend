/**
 * Error codes the API returns in its failure envelope,
 * `{ "success": false, "error": { "code", "message" }, "meta" }` (see
 * `envelope.ts`). Stable SCREAMING_SNAKE_CASE strings, as in StepX: the web
 * app maps each one to a translated message, and the server sends a short
 * English message beside it for anyone reading the API directly.
 */
export const ApiErrorCode = {
  /** The request's path or headers do not match the contract. */
  badRequest: "BAD_REQUEST",
  /** The request body is missing, not JSON, or not declared as JSON. */
  invalidBody: "INVALID_BODY",
  /** The request body is JSON but does not match the contract. */
  validationFailed: "VALIDATION_FAILED",
  /**
   * Entering a session failed. Deliberately the same answer for an unknown
   * code, a wrong password or link, and a session that is temporarily closed
   * to new attempts, so that none of these can be told apart from outside.
   */
  accessDenied: "ACCESS_DENIED",
  /** The ticket is missing, unknown or revoked, or its session no longer exists. */
  ticketInvalid: "TICKET_INVALID",
  /**
   * The owner set a new password, which put this device out of the session. It
   * comes back by entering again.
   */
  enterAgain: "ENTER_AGAIN",
  /** The session exists but its owner has disabled it. */
  sessionLocked: "SESSION_LOCKED",
  /** Only the session owner may do this. */
  ownerOnly: "OWNER_ONLY",
  limitDevices: "LIMIT_DEVICES",
  limitFiles: "LIMIT_FILES",
  limitBytes: "LIMIT_BYTES",
  /** The sessions of the key have together sent all the space the key was bought with. */
  limitPassBytes: "LIMIT_PASS_BYTES",
  limitDownloads: "LIMIT_DOWNLOADS",
  /**
   * Sessions without a key have together uploaded all they may today (UTC).
   * They take new files again the next day; text still works.
   */
  limitFreeDaily: "LIMIT_FREE_DAILY",
  /**
   * Sessions without a key have taken all they may from this network today
   * (UTC). They take its files again the next day.
   */
  limitFreeNetwork: "LIMIT_FREE_NETWORK",
  /**
   * This network has created all the sessions it may in 24 hours. It may
   * create more as its earlier ones pass 24 hours.
   */
  limitSessionsDaily: "LIMIT_SESSIONS_DAILY",
  /** The plan key has not been paid for yet. */
  passUnpaid: "PASS_UNPAID",
  /** The plan key's time is over. */
  passExpired: "PASS_EXPIRED",
  /** The file is unknown, or the chunk is not uploaded yet. */
  notFound: "NOT_FOUND",
  /** The upload grant is missing, expired, or not valid for this chunk. */
  grantInvalid: "GRANT_INVALID",
  /** The chunk was refused: wrong size, or its session ended while it was in flight. */
  chunkRejected: "CHUNK_REJECTED",
  /** A chunk upload must state its length up front. */
  lengthRequired: "LENGTH_REQUIRED",
  /** The shared note's log is full. Store a snapshot, then send the edit again. */
  noteFull: "NOTE_FULL",
  /** The snapshot leaves out entries an earlier snapshot already merged, or names entries that do not exist. */
  noteStale: "NOTE_STALE",
  payloadTooLarge: "PAYLOAD_TOO_LARGE",
  rateLimited: "RATE_LIMITED",
  /**
   * This network failed to enter a session too often: over its hourly
   * allowance, or blocked after a burst of failures in a few minutes. It may
   * not enter any session until `retryAfter` seconds have passed.
   */
  entryBlocked: "ENTRY_BLOCKED",
  /** The bot check must be passed first (see `POST /api/clearance`). */
  clearanceRequired: "CLEARANCE_REQUIRED",
  /** No session code could be allocated. Retry. */
  unavailable: "UNAVAILABLE",
  internal: "INTERNAL_ERROR",
} as const;

export type ApiErrorCode = (typeof ApiErrorCode)[keyof typeof ApiErrorCode];
