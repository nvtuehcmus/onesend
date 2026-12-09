import type { Files } from "../../../../shared/frame/serve";
import { KEEP, serve } from "../../../../shared/frame/serve";

interface Env {
  ASSETS: Files;
  APP_ORIGIN: string;
}

function policy({ APP_ORIGIN }: Env): string {
  return [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'self'",
    "style-src 'self'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${APP_ORIGIN}`,
  ].join("; ");
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    const headers = { "content-security-policy": policy(env) };
    return serve(request, env.ASSETS, {
      settings: { "onesend-app-origin": env.APP_ORIGIN },
      headers: { "origin-agent-cluster": "?1", ...headers },
      assetHeaders: { ...KEEP, ...headers },
    });
  },
};
