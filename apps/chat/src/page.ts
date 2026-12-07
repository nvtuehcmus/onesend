import { SECURITY_HEADERS, withSettings as fillIn } from "@onesend/shared/page";

/**
 * What the chat Worker adds to the chat's page: its settings, and the policy
 * it is served under. Pure, so it is tested without a Worker.
 */

export interface ChatSettings {
  /** The app's origin: the one page allowed to frame this one, and to be told how the chat is doing. */
  appOrigin: string;
  /** The address of the script that draws the chat. */
  script: string;
  /** The origin of the API that script talks to. */
  api: string;
  /** Which assistant answers, and on which of its channels. */
  agent: string;
  channel: string;
}

/** The built page with its settings filled in. */
export function withSettings(html: string, settings: ChatSettings): string {
  return fillIn(html, {
    "onesend-app-origin": settings.appOrigin,
    "onesend-chat-script": settings.script,
    "onesend-chat-api": settings.api,
    "onesend-chat-agent": settings.agent,
    "onesend-chat-channel": settings.channel,
  });
}

/**
 * Headers of the page itself. Only the chat's script runs here besides the
 * page's own, and it talks to its own API only; only the app may frame the
 * page, and only the app's pay page is framed in it. Inline styles and
 * pictures from elsewhere are allowed because the chat brings its own: nothing
 * on this origin is worth protecting from them.
 */
export function pageHeaders({ appOrigin, script, api }: ChatSettings): Record<string, string> {
  return {
    ...SECURITY_HEADERS,
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    // Where the browser can, in a process apart from the app's.
    "origin-agent-cluster": "?1",
    "content-security-policy": [
      "default-src 'none'",
      `script-src 'self' ${new URL(script).origin}`,
      `connect-src ${api}`,
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self'",
      "img-src https: data: blob:",
      `frame-src ${appOrigin}`,
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors ${appOrigin}`,
    ].join("; "),
  };
}

/** Headers of the page's script, styles and fonts: their names change when they do. */
export function assetHeaders(): Record<string, string> {
  return { ...SECURITY_HEADERS, "cache-control": "public, max-age=31536000, immutable" };
}
