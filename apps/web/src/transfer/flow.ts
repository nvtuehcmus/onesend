import { ApiErrorCode } from "@onesend/shared/contract";

import { ApiError, TransferError } from "./errors";

/** Measures throughput over a short sliding window. */
export class RateMeter {
  private readonly samples: { at: number; bytes: number }[] = [];

  constructor(private readonly windowMs = 5000) {}

  add(bytes: number, now: number): void {
    this.samples.push({ at: now, bytes });
    this.trim(now);
  }

  /** Bytes per second over the window, or null before there is enough to measure. */
  rate(now: number): number | null {
    this.trim(now);
    const first = this.samples[0];
    if (!first) return null;
    const span = now - first.at;
    if (span < 500) return null;
    let total = 0;
    for (const sample of this.samples) total += sample.bytes;
    return (total * 1000) / span;
  }

  private trim(now: number): void {
    while (this.samples.length > 0 && now - this.samples[0]!.at > this.windowMs) {
      this.samples.shift();
    }
  }
}

/**
 * Finds how many chunks to move at once by trying: it keeps going in a
 * direction while throughput improves, turns around when it drops, and halves
 * after an error.
 */
export class ConcurrencyTuner {
  private level: number;
  private direction: 1 | -1 = 1;
  private lastRate: number | null = null;

  constructor(
    private readonly min = 1,
    private readonly max = 8,
    start = 4,
  ) {
    this.level = Math.min(max, Math.max(min, start));
  }

  get current(): number {
    return this.level;
  }

  /** Feed the throughput measured since the previous call. */
  sample(bytesPerSecond: number): void {
    if (this.lastRate !== null) {
      if (bytesPerSecond < this.lastRate * 0.9) {
        if (this.direction === 1) this.direction = -1;
        else this.direction = 1;
      } else if (bytesPerSecond < this.lastRate * 1.1) {
        // No clear gain either way: stay.
        this.lastRate = bytesPerSecond;
        return;
      }
    }
    this.lastRate = bytesPerSecond;
    this.level = Math.min(this.max, Math.max(this.min, this.level + this.direction));
  }

  failure(): void {
    this.level = Math.max(this.min, Math.floor(this.level / 2));
    this.direction = 1;
    this.lastRate = null;
  }
}

export function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw new TransferError("aborted", "the transfer was cancelled");
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new TransferError("aborted", "the transfer was cancelled"));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new TransferError("aborted", "the transfer was cancelled"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Errors worth trying again: the network failed, or the server was busy or limiting. */
export function isRetryable(error: unknown): boolean {
  if (error instanceof TransferError) return error.code === "network";
  if (error instanceof ApiError) {
    return (
      error.status >= 500 ||
      error.code === ApiErrorCode.rateLimited ||
      error.code === ApiErrorCode.unavailable
    );
  }
  return false;
}

export interface RetryOptions {
  attempts?: number;
  signal?: AbortSignal;
  /** Called before each wait, for tests and for tuning concurrency. */
  onRetry?: (error: unknown, attempt: number) => void;
  /** First delay in milliseconds; doubles each time, capped at 15 seconds. */
  baseDelayMs?: number;
  /**
   * How long a lost connection is waited out, from its first failure, however
   * many attempts that takes. Other errors keep to `attempts`.
   */
  offlineGraceMs?: number;
}

/**
 * A lost connection is waited out this long. Six attempts spanned 8–15
 * seconds, so a phone or a laptop that lost its Wi-Fi for a little longer had
 * to start a 2 GB download again from the beginning.
 */
const OFFLINE_GRACE_MS = 2 * 60 * 1000;

/** While the connection is lost, it is tried again at least this often. */
const OFFLINE_MAX_DELAY_MS = 5000;

export async function withRetry<T>(task: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = options.attempts ?? 6;
  const base = options.baseDelayMs ?? 500;
  const grace = options.offlineGraceMs ?? OFFLINE_GRACE_MS;
  let offlineSince: number | null = null;
  for (let attempt = 1; ; attempt++) {
    throwIfAborted(options.signal);
    try {
      return await task();
    } catch (error) {
      if (!isRetryable(error)) throw error;
      const offline = error instanceof TransferError && error.code === "network";
      if (offline) offlineSince = offlineSince ?? Date.now();
      else offlineSince = null;
      const waitingOut = offlineSince !== null && Date.now() - offlineSince < grace;
      if (attempt >= attempts && !waitingOut) throw error;
      options.onRetry?.(error, attempt);
      let maxDelay = 15_000;
      if (offline) maxDelay = OFFLINE_MAX_DELAY_MS;
      const delay = Math.min(maxDelay, base * 2 ** Math.min(attempt - 1, 10));
      // Jitter, so parallel chunks do not retry in lockstep.
      await sleep(delay / 2 + Math.random() * (delay / 2), options.signal);
    }
  }
}

/**
 * Runs `task` for every item with a concurrency that may change while it
 * runs. The first failure stops new work, cancels what is in flight through
 * `abort`, and is rethrown once everything has settled.
 */
export function runQueue<T>(
  items: readonly T[],
  limit: () => number,
  task: (item: T) => Promise<void>,
  abort: () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let next = 0;
    let active = 0;
    let failed = false;
    let failure: unknown;

    const pump = (): void => {
      if (failed) {
        if (active === 0) {
          if (failure instanceof Error) reject(failure);
          else reject(new Error(String(failure)));
        }
        return;
      }
      if (next >= items.length && active === 0) {
        resolve();
        return;
      }
      while (active < Math.max(1, limit()) && next < items.length) {
        const item = items[next++]!;
        active += 1;
        task(item).then(
          () => {
            active -= 1;
            pump();
          },
          (error: unknown) => {
            active -= 1;
            if (!failed) {
              failed = true;
              failure = error;
              abort();
            }
            pump();
          },
        );
      }
    };
    pump();
  });
}
