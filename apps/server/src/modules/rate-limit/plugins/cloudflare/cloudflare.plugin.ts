import type { RateLimitPlugin } from "../../ports/rate-limit-plugin.port";
import type { RateLimitName } from "../../rate-limit.types";

const BINDING = {
  create: "RL_CREATE",
  access: "RL_ACCESS",
  report: "RL_REPORT",
  read: "RL_READ",
  live: "RL_LIVE",
  write: "RL_WRITE",
} as const satisfies Record<RateLimitName, keyof Env>;

export const cloudflareRateLimitPlugin: RateLimitPlugin = (env, name) => {
  const binding = env[BINDING[name]];
  return {
    async allow(key) {
      const { success } = await binding.limit({ key });
      return success;
    },
  };
};
