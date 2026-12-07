/**
 * When a stopped upload is tried again by itself: 2 seconds after it stopped,
 * then 5, 15 and 30, then every minute, for as long as the session lasts.
 */
export const RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000, 15_000, 30_000, 60_000];

/**
 * The waits of the uploads that stopped on a failure worth trying again (the
 * network, a busy server). Each upload counts its own tries; a try that sent
 * something starts the count again, and so does finishing.
 */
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

  /** Uploads waiting for their next try. */
  get size(): number {
    return this.waiting.size;
  }

  /**
   * Plans the next try of `key`, after the one that just stopped, and returns
   * how long it waits. `progressed`: that try sent something.
   */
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

  /** Whole seconds until `key` is tried again, or null when it is not waiting. */
  secondsLeft(key: string): number | null {
    const waiting = this.waiting.get(key);
    if (!waiting) return null;
    return Math.max(0, Math.ceil((waiting.at - this.now()) / 1000));
  }

  /** Tries every waiting upload now: the network is back, or the page is shown again. */
  wakeAll(): void {
    for (const key of [...this.waiting.keys()]) this.due(key);
  }

  /** Stops waiting for `key`. Its count stays: if it stops again, it waits longer. */
  stop(key: string): void {
    const waiting = this.waiting.get(key);
    if (!waiting) return;
    clearTimeout(waiting.timer);
    this.waiting.delete(key);
  }

  /** Forgets `key`: it finished, or it was put away. */
  forget(key: string): void {
    this.stop(key);
    this.tries.delete(key);
  }

  /** Forgets every upload: the session is over here. */
  clear(): void {
    for (const key of [...this.waiting.keys()]) this.stop(key);
    this.tries.clear();
  }

  private due(key: string): void {
    this.stop(key);
    this.fire(key);
  }
}
