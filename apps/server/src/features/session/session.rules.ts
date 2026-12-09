import type { DeclareFileRequest, Limits } from "../../shared/contract";
import { ApiErrorCode, MAX_NOTE_ENTRIES } from "../../shared/contract";
import {
  CHUNK_OVERHEAD_BYTES,
  chunkCount,
  isValidChunkSize,
  MAX_SEALED_NOTE_BYTES,
  MAX_SEALED_THUMB_BYTES,
  MIN_SEALED_THUMB_BYTES,
  NONCE_BYTES,
  NOTE_PAD_BLOCK,
  TAG_BYTES,
} from "../../shared/protocol";

export interface LockoutStep {
  failures: number;
  seconds: number;
}

export interface SessionRules {
  lockoutSteps: LockoutStep[];
  lockoutHardFailures: number;
  grantTtlSeconds: number;
  purgeSettleSeconds: number;
}

export interface AccessState {
  streak: number;
  failedSinceReview: number;
  blockedUntil: number;
  hardBlocked: boolean;
}

export const OPEN_ACCESS: AccessState = {
  streak: 0,
  failedSinceReview: 0,
  blockedUntil: 0,
  hardBlocked: false,
};

export function isAccessBlocked(access: AccessState, now: number): boolean {
  return access.hardBlocked || now < access.blockedUntil;
}

export function afterFailedAttempt(
  access: AccessState,
  rules: Pick<SessionRules, "lockoutSteps" | "lockoutHardFailures">,
  now: number,
): AccessState {
  const streak = access.streak + 1;
  const failedSinceReview = access.failedSinceReview + 1;
  let pauseSeconds = 0;
  for (const step of rules.lockoutSteps) {
    if (streak >= step.failures) pauseSeconds = Math.max(pauseSeconds, step.seconds);
  }
  let blockedUntil = access.blockedUntil;
  if (pauseSeconds > 0) blockedUntil = now + pauseSeconds * 1000;
  return {
    streak,
    failedSinceReview,
    blockedUntil,
    hardBlocked: access.hardBlocked || failedSinceReview >= rules.lockoutHardFailures,
  };
}

export function afterSuccessfulAttempt(access: AccessState): AccessState {
  return { ...access, streak: 0 };
}

export function mayEdit(
  record: { membersEdit?: boolean },
  device: { role: "owner" | "member" },
): boolean {
  return device.role === "owner" || (record.membersEdit ?? true);
}

export function reservedBytes(size: number, chunks: number): number {
  return size + chunks * CHUNK_OVERHEAD_BYTES;
}

export const SESSION_CEILINGS = {
  files: 10_000,
  devices: 1_000,
  thumbBytes: 64 * 1024 * 1024,
} as const;

export function checkDeclaration(
  request: Pick<DeclareFileRequest, "size" | "chunkSize" | "chunks">,
  limits: Limits,
  usage: { bytes: number; files: number },
  ceilings: { files: number } = SESSION_CEILINGS,
): ApiErrorCode | null {
  if (!isValidChunkSize(request.chunkSize)) return ApiErrorCode.badRequest;
  let expectedChunks: number;
  try {
    expectedChunks = chunkCount(request.size, request.chunkSize);
  } catch {
    return ApiErrorCode.badRequest;
  }
  if (request.chunks !== expectedChunks) return ApiErrorCode.badRequest;
  if (usage.files >= ceilings.files) return ApiErrorCode.limitFiles;
  if (usage.bytes + reservedBytes(request.size, request.chunks) > limits.maxSessionBytes) {
    return ApiErrorCode.limitBytes;
  }
  return null;
}

export function sealedChunkBound(
  file: { size: number; chunkSize: number; chunks: number },
  index: number,
): number {
  let plain = file.chunkSize;
  if (index === file.chunks - 1) plain = file.size - (file.chunks - 1) * file.chunkSize;
  return plain + CHUNK_OVERHEAD_BYTES;
}

export function isSealedSizeAcceptable(
  file: { size: number; chunkSize: number; chunks: number },
  index: number,
  sealedSize: number,
): boolean {
  return (
    Number.isInteger(index) &&
    index >= 0 &&
    index < file.chunks &&
    Number.isInteger(sealedSize) &&
    sealedSize >= CHUNK_OVERHEAD_BYTES &&
    sealedSize <= sealedChunkBound(file, index)
  );
}

export function checkThumb(size: number, stored: number): ApiErrorCode | null {
  if (size < MIN_SEALED_THUMB_BYTES || size > MAX_SEALED_THUMB_BYTES) {
    return ApiErrorCode.badRequest;
  }
  if (stored + size > SESSION_CEILINGS.thumbBytes) return ApiErrorCode.limitBytes;
  return null;
}

export function downloadsLeft(burnAfterDownloads: number | null, used: number): number {
  if (burnAfterDownloads === null) return Number.POSITIVE_INFINITY;
  return Math.max(0, burnAfterDownloads - used);
}

export function settleTime(
  destroyedAt: number,
  rules: Pick<SessionRules, "grantTtlSeconds" | "purgeSettleSeconds">,
): number {
  return destroyedAt + (rules.grantTtlSeconds + rules.purgeSettleSeconds) * 1000;
}

export const PURGE_CONFIRM_WAIT_MS = 24 * 60 * 60 * 1000;

export function recordDropTime(settleAt: number): number {
  return settleAt + PURGE_CONFIRM_WAIT_MS;
}

export function purgeBackoffMs(failures: number): number {
  return Math.min(300_000, 2_000 * 2 ** Math.min(Math.max(failures, 0), 8));
}

export interface Budget {
  windowStart: number;
  count: number;
}

export const EMPTY_BUDGET: Budget = { windowStart: 0, count: 0 };

interface BudgetWindow {
  ms: number;
  limit: number;
}

function spend(
  window: BudgetWindow,
  budget: Budget,
  now: number,
): { allowed: boolean; state: Budget } {
  let current = budget;
  if (now - budget.windowStart >= window.ms) current = { windowStart: now, count: 0 };
  if (current.count >= window.limit) return { allowed: false, state: current };
  return { allowed: true, state: { windowStart: current.windowStart, count: current.count + 1 } };
}

export const SIGNAL_WINDOW: BudgetWindow = { ms: 60_000, limit: 120 };

export function takeSignal(budget: Budget, now: number): { allowed: boolean; state: Budget } {
  return spend(SIGNAL_WINDOW, budget, now);
}

export const TOGGLE_WINDOW: BudgetWindow = { ms: 60_000, limit: 30 };

export function takeToggle(budget: Budget, now: number): { allowed: boolean; state: Budget } {
  return spend(TOGGLE_WINDOW, budget, now);
}

export const SLOT_WINDOW: BudgetWindow = { ms: 60_000, limit: 10 };

export function takeSlotChange(budget: Budget, now: number): { allowed: boolean; state: Budget } {
  return spend(SLOT_WINDOW, budget, now);
}

export const NOTE_LOG = {
  maxEntries: MAX_NOTE_ENTRIES,
  maxBytes: 4 * 1024 * 1024,
  compactEntries: 64,
  compactBytes: 256 * 1024,
  retireMs: 2 * 60 * 1000,
  maxGarbageBytes: 16 * 1024 * 1024,
} as const;

export interface NoteStats {
  last: number;
  entries: number;
  bytes: number;
  updates: number;
  updateBytes: number;
  covers: number;
  garbageBytes: number;
}

const MIN_SEALED_NOTE_BYTES = 1 + NONCE_BYTES + NOTE_PAD_BLOCK + TAG_BYTES;

export interface NoteWrite {
  kind: "update" | "snapshot";
  covers: number;
  size: number;
}

export function checkNoteWrite(write: NoteWrite, stats: NoteStats): ApiErrorCode | null {
  if (
    !Number.isInteger(write.size) ||
    write.size < MIN_SEALED_NOTE_BYTES ||
    write.size > MAX_SEALED_NOTE_BYTES
  ) {
    return ApiErrorCode.badRequest;
  }
  if (write.kind === "snapshot") {
    const valid =
      Number.isSafeInteger(write.covers) &&
      write.covers > stats.covers &&
      write.covers <= stats.last;
    if (!valid) return ApiErrorCode.noteStale;
    if (stats.garbageBytes + stats.bytes > NOTE_LOG.maxGarbageBytes) {
      return ApiErrorCode.rateLimited;
    }
    return null;
  }
  if (stats.entries >= NOTE_LOG.maxEntries || stats.bytes + write.size > NOTE_LOG.maxBytes) {
    return ApiErrorCode.noteFull;
  }
  return null;
}

export function wantsSnapshot(stats: NoteStats): boolean {
  return stats.updates >= NOTE_LOG.compactEntries || stats.updateBytes >= NOTE_LOG.compactBytes;
}

export const NOTE_WRITE_WINDOW: BudgetWindow = { ms: 10_000, limit: 60 };

export function takeNoteWrite(budget: Budget, now: number): { allowed: boolean; state: Budget } {
  return spend(NOTE_WRITE_WINDOW, budget, now);
}
