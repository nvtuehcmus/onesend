/**
 * What the Workers that serve one page have in common: pages on origins of
 * their own, which the app shows in a frame (apps/check, apps/view).
 */

/** Text safe inside a double-quoted HTML attribute. */
function attribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** A built page with its settings filled into the meta tags it reads them from, by name. */
export function withSettings(html: string, settings: Readonly<Record<string, string>>): string {
  let filled = html;
  for (const [name, value] of Object.entries(settings)) {
    filled = filled.replace(
      new RegExp(`<meta name="${name}" content="[^"]*"\\s*/?>`),
      // As a function: a value with `$&` in it must not be read as a pattern.
      () => `<meta name="${name}" content="${attribute(value)}" />`,
    );
  }
  return filled;
}

/** On every response of such a page's origin. */
export const SECURITY_HEADERS = {
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
} as const;
