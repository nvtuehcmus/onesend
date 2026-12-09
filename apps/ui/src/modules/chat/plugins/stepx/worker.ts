import type { Files } from "../../../../shared/frame/serve";
import { KEEP, serve } from "../../../../shared/frame/serve";

interface Env {
  ASSETS: Files;
  APP_ORIGIN: string;
  STEPX_SCRIPT: string;
  STEPX_API: string;
  STEPX_AGENT: string;
  STEPX_CHANNEL: string;
}

function policy({ APP_ORIGIN, STEPX_SCRIPT, STEPX_API }: Env): string {
  return [
    "default-src 'none'",
    `script-src 'self' ${new URL(STEPX_SCRIPT).origin}`,
    `connect-src ${STEPX_API}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src https: data: blob:",
    `frame-src ${APP_ORIGIN}`,
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${APP_ORIGIN}`,
  ].join("; ");
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return serve(request, env.ASSETS, {
      settings: {
        "onesend-app-origin": env.APP_ORIGIN,
        "onesend-chat-script": env.STEPX_SCRIPT,
        "onesend-chat-api": env.STEPX_API,
        "onesend-chat-agent": env.STEPX_AGENT,
        "onesend-chat-channel": env.STEPX_CHANNEL,
      },
      headers: {
        "origin-agent-cluster": "?1",
        "content-security-policy": policy(env),
      },
      assetHeaders: KEEP,
    });
  },
};
