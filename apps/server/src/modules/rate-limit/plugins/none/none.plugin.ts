import type { RateLimitPlugin } from "../../ports/rate-limit-plugin.port";

export const noRateLimitPlugin: RateLimitPlugin = () => ({
  allow: () => Promise.resolve(true),
});
