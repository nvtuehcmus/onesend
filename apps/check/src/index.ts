import { assetHeaders, pageHeaders, withSettings } from "./page";

/**
 * Serves the bot-check page at `/` and its own files under `/assets/`, and
 * nothing else. The page is the build of apps/web/check.html (served by the
 * assets binding at `/check`); its settings come from this Worker's variables.
 */
export default {
  async fetch(request, env): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    }
    const url = new URL(request.url);

    if (url.pathname === "/") {
      const page = await env.ASSETS.fetch(new URL("/check", url));
      if (!page.ok) return new Response("Not found", { status: 404 });
      const html = withSettings(await page.text(), {
        appOrigin: env.APP_ORIGIN,
        siteKey: env.TURNSTILE_SITE_KEY,
      });
      let body: string | null = html;
      if (request.method === "HEAD") body = null;
      return new Response(body, {
        headers: pageHeaders(env.APP_ORIGIN, env.CHAT_ORIGIN),
      });
    }

    if (!url.pathname.startsWith("/assets/")) return new Response("Not found", { status: 404 });
    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    for (const [name, value] of Object.entries(assetHeaders())) response.headers.set(name, value);
    return response;
  },
} satisfies ExportedHandler<Env>;
