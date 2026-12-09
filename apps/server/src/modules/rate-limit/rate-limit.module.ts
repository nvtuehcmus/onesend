import { plugins } from "../../bootstrap/plugins";
import { pluginNamed } from "../../config/plugin-named";
import type { RateLimitPlugin } from "./ports/rate-limit-plugin.port";
import type { RateLimiter } from "./ports/rate-limit.port";
import type { RateLimitName } from "./rate-limit.types";

export function createRateLimiter(env: Env, name: RateLimitName): RateLimiter {
  const plugin = pluginNamed<RateLimitPlugin>(env.RATE_LIMIT, plugins.rateLimit);
  return plugin(env, name);
}
