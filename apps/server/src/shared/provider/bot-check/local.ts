import type { BotCheck } from "./contract";

/**
 * No bot check, for development and for people who run onesend themselves
 * without one: every visitor passes.
 */
export function noBotCheck(): BotCheck {
  return {
    provider: "none",
    siteKey: null,
    page: null,
    verify: () => Promise.resolve(true),
  };
}
