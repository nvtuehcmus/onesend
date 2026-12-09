import type { Files } from "../../../../shared/frame/serve";
import { serve } from "../../../../shared/frame/serve";

interface Env {
  ASSETS: Files;
  APP_ORIGIN: string;
  CHAT_ORIGIN: string;
  TURNSTILE_SITE_KEY: string;
}

function policy({ APP_ORIGIN, CHAT_ORIGIN }: Env): string {
  return [
    "default-src 'none'",
    "script-src 'self' https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${APP_ORIGIN} ${CHAT_ORIGIN}`.trimEnd(),
  ].join("; ");
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return serve(request, env.ASSETS, {
      settings: {
        "onesend-app-origin": env.APP_ORIGIN,
        "onesend-site-key": env.TURNSTILE_SITE_KEY,
      },
      headers: { "content-security-policy": policy(env) },
      assetHeaders: {},
    });
  },
};
