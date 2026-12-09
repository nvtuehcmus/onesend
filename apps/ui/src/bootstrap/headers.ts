import { CHAT_ORIGIN, CHECK_ORIGIN, VIEW_ORIGIN } from "../config/origins";
import { PAY_PATH } from "../modules/chat";
import { plugins } from "./plugins";

function frameSources(): string[] {
  const sources = ["'self'", CHECK_ORIGIN];
  if (VIEW_ORIGIN) sources.push(VIEW_ORIGIN);
  if (CHAT_ORIGIN) sources.push(CHAT_ORIGIN);
  return sources;
}

export function contentSecurityPolicy(analytics: boolean, framedBy = ""): string {
  let script = ["'self'", "'wasm-unsafe-eval'"];
  let img = ["'self'", "data:", "blob:"];
  let connect = ["'self'"];
  if (analytics) {
    const { sources } = plugins.analytics;
    script = [...script, ...sources.script];
    img = [...img, ...sources.img];
    connect = [...connect, ...sources.connect];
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

export function headersFile(pagePaths: readonly string[], analytics: boolean): string {
  const lines = [
    "# Written by the build (apps/ui/src/bootstrap/headers.ts): edit that file, not this one.",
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
    "/s/*",
    "  Cache-Control: no-cache, no-transform",
    "  X-Robots-Tag: noindex, nofollow",
  ];
  if (analytics) {
    lines.push(`  Content-Security-Policy: ${contentSecurityPolicy(false)}`);
  }
  lines.push(
    "",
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
  lines.push(
    "",
    "/assets/*",
    "  Cache-Control: public, max-age=0, stale-while-revalidate=31536000",
    "",
    "/sw.js",
    "  Cache-Control: no-cache",
    "  Service-Worker-Allowed: /dl/",
    "",
  );
  return lines.join("\n");
}
