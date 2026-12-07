import type { RateLimiter } from "./contract";

/**
 * No rate limit, for development and for people who run onesend themselves
 * without one: every event is allowed.
 */
export function unlimitedRateLimiter(): RateLimiter {
  return { allow: () => Promise.resolve(true) };
}
