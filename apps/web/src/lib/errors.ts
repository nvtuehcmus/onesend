import { ApiErrorCode } from "@onesend/shared/contract";
import { ProtocolError } from "@onesend/shared/protocol";
import { ApiError, TransferError } from "../transfer";

import type { MessageKey, Translate } from "./i18n";
import { SaveCancelledError, SinkUnavailableError } from "./sinks";

const API_MESSAGES: Partial<Record<string, MessageKey>> = {
  [ApiErrorCode.accessDenied]: "error.access_denied",
  [ApiErrorCode.ticketInvalid]: "error.ticket_invalid",
  [ApiErrorCode.enterAgain]: "enter.again",
  [ApiErrorCode.sessionLocked]: "error.session_locked",
  [ApiErrorCode.ownerOnly]: "error.owner_only",
  [ApiErrorCode.limitDevices]: "error.limit_devices",
  [ApiErrorCode.limitFiles]: "error.limit_files",
  [ApiErrorCode.limitBytes]: "error.limit_bytes",
  [ApiErrorCode.limitPassBytes]: "error.limit_pass_bytes",
  [ApiErrorCode.limitDownloads]: "error.limit_downloads",
  [ApiErrorCode.rateLimited]: "error.rate_limited",
  [ApiErrorCode.entryBlocked]: "error.entry_blocked",
  [ApiErrorCode.unavailable]: "error.unavailable",
  [ApiErrorCode.passUnpaid]: "error.pass_unpaid",
  [ApiErrorCode.passExpired]: "error.pass_expired",
  [ApiErrorCode.limitFreeDaily]: "error.limit_free_daily",
  [ApiErrorCode.limitFreeNetwork]: "error.limit_free_network",
  [ApiErrorCode.limitSessionsDaily]: "error.limit_sessions_daily",
};

/**
 * When the free daily allowance starts again: the next midnight UTC, as a
 * time on this device's clock (07:00 in Vietnam).
 */
export function freeDayStarts(now = new Date()): string {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return clockTime(next);
}

/** A moment as a time on this device's clock, such as 14:05. */
function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

/**
 * The time a message about this error names: when the server lets the same
 * request through again, if it said, or else when the free daily allowance
 * starts again (the only other messages with a time).
 */
function timeFor(error: ApiError, now = Date.now()): string {
  // Rounded up to the minute, so the time shown is never too early.
  if (error.retryAfter !== null)
    return clockTime(Math.ceil((now + error.retryAfter * 1000) / 60_000) * 60_000);
  return freeDayStarts(new Date(now));
}

/**
 * Turns any error the app can meet into a sentence for the person using it.
 * An unexpected one is named by its kind, never by its contents, so that a
 * screenshot of it tells what happened.
 */
export function errorText(t: Translate, error: unknown): string {
  if (error instanceof ApiError) {
    return t(API_MESSAGES[error.code] ?? "error.generic", {
      time: timeFor(error),
      cause: `${error.status} ${error.code}`,
    });
  }
  if (error instanceof TransferError) {
    if (error.code === "network") return t("error.network");
    if (error.code === "file_changed") return t("error.file_changed");
    if (error.code === "not_same_file") return t("error.not_same_file");
    if (error.code === "unverifiable") return t("error.unverifiable");
    if (error.code === "read_denied") return t("error.read_denied");
    if (error.code === "codec_unsupported") return t("error.codec_unsupported");
    if (error.code === "bad_length" || error.code === "bad_response") return t("error.integrity");
    if (error.code === "peer_gone") return t("error.peer_gone");
  }
  if (error instanceof ProtocolError) {
    if (error.code === "kdf_rejected") return t("error.kdf_rejected");
    if (error.code === "authentication_failed") return t("error.integrity");
  }
  if (error instanceof SinkUnavailableError) return t("error.sink");
  // Saving a file was stopped outside the page: by the person, or by an app whose web view saves none.
  if (error instanceof SaveCancelledError) return t("error.not_saved");
  // By name: lib/clearance imports this module, so this one does not import it back.
  if (error instanceof Error && error.name === "BotCheckCancelled") return t("check.cancelled");
  let cause = "unknown";
  if (error instanceof Error) cause = error.name;
  return t("error.generic", { cause });
}

export function isApiError(error: unknown, code: ApiErrorCode): boolean {
  return error instanceof ApiError && error.code === code;
}
