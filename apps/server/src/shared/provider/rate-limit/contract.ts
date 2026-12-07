/**
 * A coarse, approximate limit on how often something may happen. Used to slow
 * down anonymous traffic. Exact counting (wrong-password lockout, for example)
 * is done by the session itself and never by a rate limiter.
 */
export interface RateLimiter {
  /** Counts one event for `key`. Resolves false when the key is over its limit. */
  allow(key: string): Promise<boolean>;
}

/**
 * The limits the application declares. Each maps to a configured limiter.
 * "read" covers what every page loads (configuration, the sponsor's logo), so
 * that browsing never spends what entering a session needs. "live" covers the
 * visit counter's stream, which every page opens and reopens after a drop, and
 * P2P mode's.
 */
export type RateLimitName = "create" | "access" | "report" | "read" | "live";
