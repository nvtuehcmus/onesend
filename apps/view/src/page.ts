import { SECURITY_HEADERS, withSettings as fillIn } from "@onesend/shared/page";

/**
 * What the view Worker adds to the PDF viewer's page: its one setting, and the
 * policy it is served under. Pure, so it is tested without a Worker.
 */

/** The built page with the app's origin filled in: the one page it answers to. */
export function withSettings(html: string, appOrigin: string): string {
  return fillIn(html, { "onesend-app-origin": appOrigin });
}

/**
 * The policy of everything served here: the page, and the worker it starts,
 * which takes its policy from its own response. They load from this origin
 * only and connect to this origin only, so a PDF that took them over would
 * have nowhere to send what it finds; only the app may frame the page.
 * WebAssembly decodes some of the pictures in a PDF.
 */
function policy(appOrigin: string): string {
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
    `frame-ancestors ${appOrigin}`,
  ].join("; ");
}

/** Headers of the page itself. */
export function pageHeaders(appOrigin: string): Record<string, string> {
  return {
    ...SECURITY_HEADERS,
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    // Where the browser can, in a process apart from the app's.
    "origin-agent-cluster": "?1",
    "content-security-policy": policy(appOrigin),
  };
}

/** Headers of the page's scripts, styles, fonts and the library's files: their names change when they do. */
export function assetHeaders(appOrigin: string): Record<string, string> {
  return {
    ...SECURITY_HEADERS,
    "cache-control": "public, max-age=31536000, immutable",
    "content-security-policy": policy(appOrigin),
  };
}
