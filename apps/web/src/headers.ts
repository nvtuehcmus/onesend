/**
 * The headers of the static files (Workers Static Assets' `_headers` file),
 * written by the build next to the pages (src/prerender.tsx) because they
 * follow from two things the build knows: which pages are public, and
 * whether this build measures them with Google Analytics. API responses set
 * their own headers in apps/server/src/app.ts.
 */

import { CHAT_ORIGIN } from "./chat/origin";
import { PAY_PATH } from "./chat/pay-link";
import { VIEW_ORIGIN } from "./view/origin";

/**
 * The bot-check page's origin, which the app may show in a frame (frame-src):
 * that page runs the widget, apart from everything here. An instance on
 * another domain puts its own check page's origin here.
 */
const CHECK_ORIGIN = "https://check.onesend.click";

/** Every origin the app may show in a frame: its own (the download worker's), the bot check's, the PDF viewer's and the chat's. */
function frameSources(): string[] {
  const sources = ["'self'", CHECK_ORIGIN];
  if (VIEW_ORIGIN) sources.push(VIEW_ORIGIN);
  if (CHAT_ORIGIN) sources.push(CHAT_ORIGIN);
  return sources;
}

/** Where Google Analytics 4 loads from and sends to, as Google's guidance for a CSP lists them. */
const ANALYTICS = {
  script: ["https://www.googletagmanager.com"],
  img: ["https://*.google-analytics.com", "https://www.googletagmanager.com"],
  connect: [
    "https://*.google-analytics.com",
    "https://*.analytics.google.com",
    "https://www.googletagmanager.com",
  ],
};

/**
 * The app's policy: scripts from this origin only, plus WebAssembly
 * (Argon2id); no inline script and no outside connection. With analytics,
 * the public pages may also load Google's tag and send to Google Analytics.
 * `framedBy` is another origin that may show the page in a frame.
 */
export function contentSecurityPolicy(analytics: boolean, framedBy = ""): string {
  let script = ["'self'", "'wasm-unsafe-eval'"];
  let img = ["'self'", "data:", "blob:"];
  let connect = ["'self'"];
  if (analytics) {
    script = [...script, ...ANALYTICS.script];
    img = [...img, ...ANALYTICS.img];
    connect = [...connect, ...ANALYTICS.connect];
  }
  return [
    "default-src 'none'",
    `script-src ${script.join(" ")}`,
    "style-src 'self'",
    `img-src ${img.join(" ")}`,
    "media-src 'self' blob:",
    "font-src 'self'",
    `connect-src ${connect.join(" ")}`,
    "worker-src 'self'",
    `frame-src ${frameSources().join(" ")}`,
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors 'self' ${framedBy}`.trimEnd(),
  ].join("; ");
}

/**
 * The `_headers` file. `pagePaths` are the addresses of the public pages;
 * those under `/policy/` and `/en/` are covered by one rule each.
 */
export function headersFile(pagePaths: readonly string[], analytics: boolean): string {
  const lines = [
    "# Written by the build (apps/web/src/headers.ts): edit that file, not this one.",
    "",
    "/*",
    `  Content-Security-Policy: ${contentSecurityPolicy(analytics)}`,
    "  Referrer-Policy: no-referrer",
    "  X-Content-Type-Options: nosniff",
    "  Cross-Origin-Opener-Policy: same-origin",
    "  Cross-Origin-Resource-Policy: same-origin",
    "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()",
    "  Strict-Transport-Security: max-age=63072000; includeSubDomains",
    "",
    // The app is one HTML document, served for each of its pages. "no-transform"
    // keeps the network in front of it (Cloudflare's edge) from rewriting it, for
    // example by adding a script of its own: the page must be exactly what the
    // build produced. It is kept off the scripts and fonts, which the edge may
    // still compress.
    "/s/*",
    "  Cache-Control: no-cache, no-transform",
    // A session's page is private and short-lived: never in a search engine's index.
    "  X-Robots-Tag: noindex, nofollow",
  ];
  if (analytics) {
    // A second policy, without Google: a page under two policies obeys both,
    // so a session's page opened by its address never loads the tag.
    lines.push(`  Content-Security-Policy: ${contentSecurityPolicy(false)}`);
  }
  lines.push(
    "",
    // The one page the chat shows in a frame. A policy of its own, in place of the site's.
    PAY_PATH,
    "  ! Content-Security-Policy",
    `  Content-Security-Policy: ${contentSecurityPolicy(false, CHAT_ORIGIN)}`,
    "  Cache-Control: no-cache, no-transform",
    "  X-Robots-Tag: noindex, nofollow",
  );
  const pages = new Set(["/index.html", "/policy/*", "/en/*"]);
  for (const path of pagePaths) {
    if (!path.startsWith("/policy/") && !path.startsWith("/en/")) pages.add(path);
  }
  for (const path of [...pages].sort()) {
    lines.push("", path, "  Cache-Control: no-cache, no-transform");
  }
  lines.push("", "/sw.js", "  Cache-Control: no-cache", "  Service-Worker-Allowed: /dl/", "");
  return lines.join("\n");
}
