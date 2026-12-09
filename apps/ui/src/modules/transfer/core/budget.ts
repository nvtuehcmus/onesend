import { TransferError } from "../transfer.errors";

const MiB = 1024 * 1024;

export interface DeviceHints {
  memoryGiB?: number | null;
  mobile?: boolean | null;
}

export function chunkMemory(plainBytes: number): number {
  return 2 * plainBytes;
}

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

const BUDGET_PER_GIB = { desktop: 32 * MiB, mobile: 24 * MiB };
const MIN_BUDGET = 32 * MiB;
const MAX_BUDGET = 256 * MiB;

const UNKNOWN_GIB = { desktop: 4, mobile: 2 };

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

export class MemoryBudget {
  private held = 0;
  private readonly waiting: Waiter[] = [];

  constructor(readonly limit: number) {
    if (!(limit > 0)) throw new RangeError("a memory budget must be positive");
  }

  get used(): number {
    return this.held;
  }

  slots(bytes: number): number {
    return Math.max(1, Math.floor(this.limit / Math.max(1, bytes)));
  }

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

export function reserve(
  budget: MemoryBudget | undefined,
  plainBytes: number,
  signal?: AbortSignal,
): Promise<() => void> {
  if (budget) return budget.acquire(chunkMemory(plainBytes), signal);
  return Promise.resolve(NOTHING_HELD);
}
