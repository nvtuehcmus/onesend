import type { RateLimitName } from "../rate-limit.types";
import type { RateLimiter } from "./rate-limit.port";

export type RateLimitPlugin = (env: Env, name: RateLimitName) => RateLimiter;
