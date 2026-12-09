import type { BotCheckPlugin } from "../../ports/bot-check-plugin.port";
import { turnstileBotCheck } from "./turnstile.adapter";

export const cloudflareBotCheckPlugin: BotCheckPlugin = (env) => {
  if (!env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY || !env.BOT_CHECK_PAGE) {
    throw new Error(
      "the Turnstile bot check needs TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY and BOT_CHECK_PAGE",
    );
  }
  return turnstileBotCheck({
    siteKey: env.TURNSTILE_SITE_KEY,
    secretKey: env.TURNSTILE_SECRET_KEY,
    page: env.BOT_CHECK_PAGE,
  });
};
