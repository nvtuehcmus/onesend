/**
 * The rules of a session as pure functions: no storage, no clock, no network.
 * The session object applies them; the tests pin them down.
 */
import type { DeclareFileRequest, Limits } from "@onesend/shared/contract";
import { ApiErrorCode, MAX_NOTE_ENTRIES } from "@onesend/shared/contract";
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
} from "@onesend/shared/protocol";

export interface LockoutStep {
  /** Wrong attempts in a row that trigger this step. */
  failures: number;
  /** How long new attempts are refused afterwards. */
  seconds: number;
}

/** Numbers copied from the settings when a session is created. */
export interface SessionRules {
  lockoutSteps: LockoutStep[];
  lockoutHardFailures: number;
  grantTtlSeconds: number;
  purgeSettleSeconds: number;
}

/** Wrong passwords or links tried against a session, and what that led to. */
export interface AccessState {
  /** Wrong attempts since the last successful entry. */
  streak: number;
  /** Wrong attempts since the owner last reopened the session. */
  failedSinceReview: number;
  /** New attempts are refused until this time. */
  blockedUntil: number;
  /** New attempts are refused until the owner reopens the session. */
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

/**
 * A wrong attempt counts twice: towards the streak, which sets a pause that
 * grows with each step, and towards the total, which closes entry for good
 * once it reaches the hard limit.
 */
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

/** A successful entry ends the streak. The total stays until the owner reviews it. */
export function afterSuccessfulAttempt(access: AccessState): AccessState {
  return { ...access, streak: 0 };
}

/**
 * Whether a device may add and delete files and edit the Text: the owner
 * always; other devices only while the owner lets them, which is chosen when
 * the session is created and can be changed while it runs. Records from before
 * the choice existed let every device, as they did then.
 */
export function mayEdit(
  record: { membersEdit?: boolean },
  device: { role: "owner" | "member" },
): boolean {
  return device.role === "owner" || (record.membersEdit ?? true);
}

/** Sealed bytes a file may occupy: its plaintext plus the overhead of every chunk. */
export function reservedBytes(size: number, chunks: number): number {
  return size + chunks * CHUNK_OVERHEAD_BYTES;
}

/**
 * Safety ceilings. They are not limits of a plan, which only sets a session's
 * space and lifetime, and no real session comes near them: they bound how
 * much one session can make the stores hold (rows in the session object,
 * objects in the bucket), so that, for example, a script cannot fill a
 * session with millions of empty files.
 */
export const SESSION_CEILINGS = {
  files: 10_000,
  devices: 1_000,
  /** Thumbnails come on top of the session's space. Past this, files go without: a few thousand have one. */
  thumbBytes: 64 * 1024 * 1024,
} as const;

/** Decides whether a file may be added. Returns the refusal, or null when it may. */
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

/**
 * Largest sealed size chunk `index` of a file may have. The last chunk is
 * bounded by what is left of the declared size, so a file can never store more
 * than was reserved for it.
 */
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

/**
 * Decides whether a sealed thumbnail of `size` bytes may be stored, beside the
 * `stored` bytes of the session's other ones. Returns the refusal, or null
 * when it may.
 */
export function checkThumb(size: number, stored: number): ApiErrorCode | null {
  if (size < MIN_SEALED_THUMB_BYTES || size > MAX_SEALED_THUMB_BYTES) {
    return ApiErrorCode.badRequest;
  }
  if (stored + size > SESSION_CEILINGS.thumbBytes) return ApiErrorCode.limitBytes;
  return null;
}

/**
 * Downloads a session still allows. Only the owner's burn-after setting bounds
 * them: without it, files may be downloaded any number of times.
 */
export function downloadsLeft(burnAfterDownloads: number | null, used: number): number {
  if (burnAfterDownloads === null) return Number.POSITIVE_INFINITY;
  return Math.max(0, burnAfterDownloads - used);
}

/**
 * When a destroyed session may be checked one last time. An upload that held a
 * valid grant when the session ended can still land a chunk until that grant
 * expires; only after that is an empty listing final.
 */
export function settleTime(
  destroyedAt: number,
  rules: Pick<SessionRules, "grantTtlSeconds" | "purgeSettleSeconds">,
): number {
  return destroyedAt + (rules.grantTtlSeconds + rules.purgeSettleSeconds) * 1000;
}

/**
 * How long an ended session's record waits, after its settle time, for the
 * purge queue to say the deletion is done.
 */
export const PURGE_CONFIRM_WAIT_MS = 24 * 60 * 60 * 1000;

/** When an ended session's record goes even if the purge queue never said it was done. */
export function recordDropTime(settleAt: number): number {
  return settleAt + PURGE_CONFIRM_WAIT_MS;
}

/** Delay before a failed purge step is tried again: 2 s, 4 s, 8 s … capped at 5 minutes. */
export function purgeBackoffMs(failures: number): number {
  return Math.min(300_000, 2_000 * 2 ** Math.min(Math.max(failures, 0), 8));
}

/** Actions counted in a fixed time window. */
export interface Budget {
  windowStart: number;
  count: number;
}

export const EMPTY_BUDGET: Budget = { windowStart: 0, count: 0 };

/** At most `limit` actions in every window of `ms`. */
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

/**
 * How many signalling messages one connection may send. Opening a connection
 * takes an offer, an answer and a few dozen address candidates; the budget
 * leaves room for several attempts and stops the stream from being used as a
 * general relay between devices.
 */
export const SIGNAL_WINDOW: BudgetWindow = { ms: 60_000, limit: 120 };

/** Spends one message of a connection's signalling budget. */
export function takeSignal(budget: Budget, now: number): { allowed: boolean; state: Budget } {
  return spend(SIGNAL_WINDOW, budget, now);
}

/**
 * How often one connection may join or leave the local-network view. Each
 * time, every connection of the session is told, so a connection that toggles
 * without end would make the session send far more than it receives.
 */
export const TOGGLE_WINDOW: BudgetWindow = { ms: 60_000, limit: 30 };

/** Spends one join or leave of a connection's toggle budget. */
export function takeToggle(budget: Budget, now: number): { allowed: boolean; state: Budget } {
  return spend(TOGGLE_WINDOW, budget, now);
}

/**
 * How often a session's owner may change how it is entered. Each change is a
 * write to the blob store and is told to every device, and nobody needs many.
 */
export const SLOT_WINDOW: BudgetWindow = { ms: 60_000, limit: 10 };

/** Spends one change to how a session is entered. */
export function takeSlotChange(budget: Budget, now: number): { allowed: boolean; state: Budget } {
  return spend(SLOT_WINDOW, budget, now);
}

// ── The shared note ─────────────────────────────────────────────────────────

/**
 * How large the shared note's log may grow, and when a writer is asked to
 * store a snapshot. A snapshot replaces the entries it merges, so a busy note
 * stays small; a log that reaches the hard limits takes no more edits until
 * someone stores one.
 */
export const NOTE_LOG = {
  maxEntries: MAX_NOTE_ENTRIES,
  maxBytes: 4 * 1024 * 1024,
  /** Edits after the last snapshot past which the writer is asked for a new one. */
  compactEntries: 64,
  compactBytes: 256 * 1024,
  /** How long a replaced entry stays readable, for a read that listed it a moment before. */
  retireMs: 2 * 60 * 1000,
  /**
   * Replaced entries that may wait for deletion at once. Without it, snapshots
   * that each replace the one before could store far more than the log allows
   * for those two minutes. A refused snapshot is sent again later.
   */
  maxGarbageBytes: 16 * 1024 * 1024,
} as const;

/** What the note's log holds now. */
export interface NoteStats {
  /** The last entry accepted, kept or merged since. 0 for an empty note. */
  last: number;
  /** Entries and sealed bytes stored. */
  entries: number;
  bytes: number;
  /** Edits stored after the snapshot (all of them when there is none). */
  updates: number;
  updateBytes: number;
  /** The last entry the snapshot merges; 0 when there is none. */
  covers: number;
  /** Sealed bytes of replaced entries still waiting for deletion. */
  garbageBytes: number;
}

/** The smallest sealed note message: one padding block, with version, nonce and tag. */
const MIN_SEALED_NOTE_BYTES = 1 + NONCE_BYTES + NOTE_PAD_BLOCK + TAG_BYTES;

export interface NoteWrite {
  kind: "update" | "snapshot";
  /** For a snapshot: the last entry it merges. */
  covers: number;
  /** Sealed bytes. */
  size: number;
}

/** Decides whether an entry may be added to the note. Returns the refusal, or null when it may. */
export function checkNoteWrite(write: NoteWrite, stats: NoteStats): ApiErrorCode | null {
  if (
    !Number.isInteger(write.size) ||
    write.size < MIN_SEALED_NOTE_BYTES ||
    write.size > MAX_SEALED_NOTE_BYTES
  ) {
    return ApiErrorCode.badRequest;
  }
  if (write.kind === "snapshot") {
    // A snapshot must merge more than the one before it, and only entries that exist.
    const valid =
      Number.isSafeInteger(write.covers) &&
      write.covers > stats.covers &&
      write.covers <= stats.last;
    if (!valid) return ApiErrorCode.noteStale;
    // What it replaces waits two minutes before it is deleted; until enough
    // of that is gone, the snapshot must wait too.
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

/** Whether the device that just added an edit should store a snapshot. */
export function wantsSnapshot(stats: NoteStats): boolean {
  return stats.updates >= NOTE_LOG.compactEntries || stats.updateBytes >= NOTE_LOG.compactBytes;
}

/**
 * How many entries one device may add to the note. An editor sends a few a
 * second while someone types; the budget stops a device from using the note
 * to flood the others or the store.
 */
export const NOTE_WRITE_WINDOW: BudgetWindow = { ms: 10_000, limit: 60 };

/** Spends one write of a device's note budget. */
export function takeNoteWrite(budget: Budget, now: number): { allowed: boolean; state: Budget } {
  return spend(NOTE_WRITE_WINDOW, budget, now);
}
