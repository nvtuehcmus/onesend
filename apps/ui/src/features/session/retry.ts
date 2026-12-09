export const RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000, 15_000, 30_000, 60_000];

export class RetryTimers {
  private readonly waiting = new Map<
    string,
    { at: number; timer: ReturnType<typeof setTimeout> }
  >();
  private readonly tries = new Map<string, number>();

  constructor(
    private readonly fire: (key: string) => void,
    private readonly delays: readonly number[] = RETRY_DELAYS_MS,
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.waiting.size;
  }

  schedule(key: string, progressed: boolean): number {
    this.stop(key);
    let count = (this.tries.get(key) ?? -1) + 1;
    if (progressed) count = 0;
    this.tries.set(key, count);
    const delay = this.delays[Math.min(count, this.delays.length - 1)] ?? 0;
    const timer = setTimeout(() => this.due(key), delay);
    this.waiting.set(key, { at: this.now() + delay, timer });
    return delay;
  }

  secondsLeft(key: string): number | null {
    const waiting = this.waiting.get(key);
    if (!waiting) return null;
    return Math.max(0, Math.ceil((waiting.at - this.now()) / 1000));
  }

  wakeAll(): void {
    for (const key of [...this.waiting.keys()]) this.due(key);
  }

  stop(key: string): void {
    const waiting = this.waiting.get(key);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.waiting.delete(key);
  }

  forget(key: string): void {
    this.stop(key);
    this.tries.delete(key);
  }

  clear(): void {
    for (const key of [...this.waiting.keys()]) this.stop(key);
    this.tries.clear();
  }

  private due(key: string): void {
    this.stop(key);
    this.fire(key);
  }
}
