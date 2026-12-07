import { SECURITY_HEADERS, withSettings as fillIn } from "@onesend/shared/page";

/**
 * What the check Worker adds to the bot-check page: its two settings, and the
 * policy it is served under. Pure, so it is tested without a Worker.
 */

export interface CheckSettings {
  /** The app's origin: the one page allowed to frame this one, and to receive its token. */
  appOrigin: string;
  /** The Turnstile widget's public key. */
  siteKey: string;
}

/** The built page with its settings filled in. */
export function withSettings(html: string, settings: CheckSettings): string {
  return fillIn(html, {
    "onesend-app-origin": settings.appOrigin,
    "onesend-site-key": settings.siteKey,
  });
}

/**
 * Headers of the page itself. Only the widget's own origin may run script
 * here besides this one; only the app may frame it, its pay page in the
 * chat's frame included, where every page above has to be named. Inline
 * styles are allowed because the widget sets them on the elements it adds:
 * nothing on this origin is worth protecting from them.
 */
export function pageHeaders(appOrigin: string, chatOrigin: string): Record<string, string> {
  return {
    ...SECURITY_HEADERS,
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    "content-security-policy": [
      "default-src 'none'",
      "script-src 'self' https://challenges.cloudflare.com",
      "frame-src https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self'",
      "font-src 'self'",
      "connect-src 'none'",
      "base-uri 'none'",
      "form-action 'none'",
      `frame-ancestors ${appOrigin} ${chatOrigin}`.trimEnd(),
    ].join("; "),
  };
}

/** Headers added to the page's scripts, styles and fonts. */
export function assetHeaders(): Record<string, string> {
  return { ...SECURITY_HEADERS };
}
