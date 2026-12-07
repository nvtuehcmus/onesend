import type { BotCheck } from "./contract";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Cloudflare Turnstile. A token is valid for five minutes and for one
 * verification, and it names the host of the page it was produced on, which
 * must be the check page: a token from another page using the same widget is
 * refused.
 */
export function turnstileBotCheck(config: {
  siteKey: string;
  secretKey: string;
  page: string;
}): BotCheck {
  const pageHost = new URL(config.page).hostname;
  return {
    provider: "turnstile",
    siteKey: config.siteKey,
    page: config.page,

    async verify(token, remoteIp) {
      const body: { secret: string; response: string; remoteip?: string } = {
        secret: config.secretKey,
        response: token,
      };
      if (remoteIp) body.remoteip = remoteIp;
      const response = await fetch(SITEVERIFY_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) return false;
      const result = await response.json<{ success?: boolean; hostname?: string }>();
      return result.success === true && result.hostname === pageHost;
    },
  };
}
