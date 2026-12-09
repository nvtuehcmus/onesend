import { ApiErrorCode } from "@onesend/server/contract";
import { ProtocolError } from "@onesend/server/protocol";

import { BotCheckCancelled } from "../../modules/bot-check";
import { SaveCancelledError, SinkUnavailableError } from "../../modules/download";
import { ApiError, TransferError } from "../../modules/transfer";
import type { MessageKey, Translate } from "./i18n";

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

export function freeDayStarts(now = new Date()): string {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return clockTime(next);
}

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
}

function timeFor(error: ApiError, now = Date.now()): string {
  if (error.retryAfter !== null)
    return clockTime(Math.ceil((now + error.retryAfter * 1000) / 60_000) * 60_000);
  return freeDayStarts(new Date(now));
}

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
  if (error instanceof SaveCancelledError) return t("error.not_saved");
  if (error instanceof BotCheckCancelled) return t("check.cancelled");
  let cause = "unknown";
  if (error instanceof Error) cause = error.name;
  return t("error.generic", { cause });
}

export function isApiError(error: unknown, code: ApiErrorCode): boolean {
  return error instanceof ApiError && error.code === code;
}
