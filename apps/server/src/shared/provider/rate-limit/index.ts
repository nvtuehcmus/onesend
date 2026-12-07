import type { RateLimiter, RateLimitName } from "./contract";

import type { ProviderEnv } from "../wiring";
import { wireRateLimiter } from "../wiring";

export type { RateLimiter, RateLimitName } from "./contract";

export function createRateLimiter(env: ProviderEnv, name: RateLimitName): RateLimiter {
  return wireRateLimiter(env, name);
}
