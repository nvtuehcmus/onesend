import type { RateLimiter } from "./contract";

/**
 * Cloudflare's rate limiting binding. Counts are kept per Cloudflare location
 * and are eventually consistent, so the limit is approximate by design.
 */
export function cloudflareRateLimiter(binding: RateLimit): RateLimiter {
  return {
    async allow(key) {
      const { success } = await binding.limit({ key });
      return success;
    },
  };
}
