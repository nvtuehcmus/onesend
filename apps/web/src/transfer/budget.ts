import { TransferError } from "./errors";

const MiB = 1024 * 1024;

/**
 * What the browser says about the device it runs on. Any of it may be
 * missing: Safari and Firefox tell neither the memory nor the form factor.
 */
export interface DeviceHints {
  /**
   * `navigator.deviceMemory`: GiB of memory, rounded to a power of two. Only
   * Chromium tells it; older versions say no more than 8, newer ones up to 32.
   */
  memoryGiB?: number | null;
  /** A phone or a tablet. */
  mobile?: boolean | null;
}

/**
 * Memory a chunk occupies while it moves, counted twice its plaintext: a chunk
 * being sent is held sealed by the page and once more by the browser as the
 * request body; a chunk being received is held sealed, then opened, until the
 * sink takes it. (The 30 bytes that sealing adds are left out.)
 */
export function chunkMemory(plainBytes: number): number {
  return 2 * plainBytes;
}

/**
 * How many chunks of `chunkSize` one transfer moves at once: at most `limit`,
 * no more than `budget` holds, and at least one.
 */
export function chunksAtOnce(
  budget: MemoryBudget | undefined,
  chunkSize: number,
  limit: number,
): number {
  return Math.max(
    1,
    Math.min(limit, budget?.slots(chunkMemory(chunkSize)) ?? Number.POSITIVE_INFINITY),
  );
}

/** Budget per GiB of device memory. A phone lets a page use less of its memory than a computer. */
const BUDGET_PER_GIB = { desktop: 32 * MiB, mobile: 24 * MiB };
const MIN_BUDGET = 32 * MiB;
const MAX_BUDGET = 256 * MiB;

/**
 * Memory assumed when the browser does not tell: a computer with 4 GiB, a
 * phone with 2 GiB. A device that keeps quiet is planned like a modest one,
 * never like a strong one.
 */
const UNKNOWN_GIB = { desktop: 4, mobile: 2 };

/**
 * The chunk memory a device's transfers may hold together, from what the
 * browser tells about the device. With the 8 MiB chunks that every upload
 * uses, one transfer then moves at once:
 *
 *   computer with 4 GiB or more, or one that does not tell → 128–256 MiB: 6 up, 4 down
 *   phone with 4 GiB or more → 96–192 MiB: 6 up, 4 down
 *   computer with 2 GiB → 64 MiB: 4 up, 4 down
 *   phone with 2 GiB, or one that does not tell → 48 MiB: 3 up, 3 down
 *   1 GiB or less → 32 MiB: 2 up, 2 down
 *
 * Chunks stay at 8 MiB on every device. Larger ones would mean fewer
 * requests, but on onesend.click on 04/12/2026 they uploaded slower (16 MiB
 * at 11–19 MB/s, 32 MiB at 9–21 MB/s, against 18–21 MB/s for 8 MiB, taken in
 * turns on one line) and held more memory. A file with larger chunks, from
 * another client, still downloads within the budget, one chunk at a time if
 * need be.
 */
export function deviceBudget(hints: DeviceHints): number {
  let form: "mobile" | "desktop" = "desktop";
  if (hints.mobile) form = "mobile";
  const memory = hints.memoryGiB;
  let gib = UNKNOWN_GIB[form];
  if (typeof memory === "number" && memory > 0) gib = memory;
  return Math.min(MAX_BUDGET, Math.max(MIN_BUDGET, gib * BUDGET_PER_GIB[form]));
}

interface Waiter {
  bytes: number;
  grant: (release: () => void) => void;
}

/**
 * The chunk memory that all transfers of one device share. A chunk waits for
 * room before it is read from the file or fetched, and gives the room back
 * once it has been sent or written, so uploads and downloads running together
 * still hold no more than the device was planned for.
 *
 * Room is handed out in the order it was asked for. A download asks chunk by
 * chunk in file order, so the chunk its writer needs next is never stuck
 * behind chunks fetched after it, and a large chunk is never passed over for
 * ever by smaller ones. A request larger than the whole budget goes through
 * alone, once nothing else is held: a file sent with larger chunks than this
 * device would use still downloads, one chunk at a time.
 *
 * A transfer whose sink stops taking data keeps its room until it moves on or
 * is cancelled, and others wait meanwhile: on a weak device that is the point.
 */
export class MemoryBudget {
  private held = 0;
  private readonly waiting: Waiter[] = [];

  constructor(readonly limit: number) {
    if (!(limit > 0)) throw new RangeError("a memory budget must be positive");
  }

  /** Bytes held now. */
  get used(): number {
    return this.held;
  }

  /** How many requests of `bytes` fit at once; at least one. */
  slots(bytes: number): number {
    return Math.max(1, Math.floor(this.limit / Math.max(1, bytes)));
  }

  /**
   * Waits until `bytes` fit, then holds them. Resolves to the function that
   * gives them back; calling it more than once is harmless. Rejects, and
   * leaves the queue, when `signal` aborts first.
   */
  acquire(bytes: number, signal?: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new TransferError("aborted", "the transfer was cancelled"));
        return;
      }
      const waiter: Waiter = { bytes, grant: () => undefined };
      const onAbort = () => {
        const at = this.waiting.indexOf(waiter);
        if (at < 0) return;
        this.waiting.splice(at, 1);
        reject(new TransferError("aborted", "the transfer was cancelled"));
        // The ones behind it may fit now.
        this.serve();
      };
      waiter.grant = (release) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(release);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiting.push(waiter);
      this.serve();
    });
  }

  private serve(): void {
    for (;;) {
      const next = this.waiting[0];
      if (!next || (this.held > 0 && this.held + next.bytes > this.limit)) return;
      this.waiting.shift();
      this.held += next.bytes;
      let released = false;
      next.grant(() => {
        if (released) return;
        released = true;
        this.held -= next.bytes;
        this.serve();
      });
    }
  }
}

const NOTHING_HELD = (): void => undefined;

/**
 * Room for a chunk of `plainBytes` in `budget`; without a budget, nothing to
 * wait for. Asks synchronously, so chunks asked for in a loop queue in order.
 */
export function reserve(
  budget: MemoryBudget | undefined,
  plainBytes: number,
  signal?: AbortSignal,
): Promise<() => void> {
  if (budget) return budget.acquire(chunkMemory(plainBytes), signal);
  return Promise.resolve(NOTHING_HELD);
}
