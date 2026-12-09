export interface Files {
  fetch(input: Request | URL): Promise<Response>;
}

type Values = Readonly<Record<string, string>>;

export interface Page {
  settings: Values;
  headers: Values;
  assetHeaders: Values;
}

const SECURITY_HEADERS: Values = {
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "cross-origin-resource-policy": "same-origin",
  "strict-transport-security": "max-age=63072000; includeSubDomains",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

export const KEEP: Values = { "cache-control": "public, max-age=31536000, immutable" };

function attribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function withSettings(html: string, settings: Values): string {
  let filled = html;
  for (const [name, value] of Object.entries(settings)) {
    filled = filled.replace(
      new RegExp(`<meta name="${name}" content="[^"]*"\\s*/?>`),
      () => `<meta name="${name}" content="${attribute(value)}" />`,
    );
  }
  return filled;
}

export async function serve(request: Request, files: Files, page: Page): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const url = new URL(request.url);

  if (url.pathname === "/") {
    const built = await files.fetch(new URL("/", url));
    if (!built.ok) return new Response("Not found", { status: 404 });
    let body: string | null = withSettings(await built.text(), page.settings);
    if (request.method === "HEAD") body = null;
    const headers = {
      ...SECURITY_HEADERS,
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      ...page.headers,
    };
    return new Response(body, { headers });
  }

  if (!url.pathname.startsWith("/assets/")) return new Response("Not found", { status: 404 });
  const asset = await files.fetch(request);
  const response = new Response(asset.body, asset);
  if (!asset.ok && asset.status !== 304) return response;
  for (const [name, value] of Object.entries({ ...SECURITY_HEADERS, ...page.assetHeaders })) {
    response.headers.set(name, value);
  }
  return response;
}
