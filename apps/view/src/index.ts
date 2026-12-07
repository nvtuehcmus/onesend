import { assetHeaders, pageHeaders, withSettings } from "./page";

/**
 * Serves the PDF viewer's page at `/` and its own files under `/assets/`, and
 * nothing else. The page is the build of apps/web/view.html (served by the
 * assets binding at `/view`); its setting comes from this Worker's variable.
 */
export default {
  async fetch(request, env): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    }
    const url = new URL(request.url);

    if (url.pathname === "/") {
      const page = await env.ASSETS.fetch(new URL("/view", url));
      if (!page.ok) return new Response("Not found", { status: 404 });
      let body: string | null = withSettings(await page.text(), env.APP_ORIGIN);
      if (request.method === "HEAD") body = null;
      return new Response(body, { headers: pageHeaders(env.APP_ORIGIN) });
    }

    if (!url.pathname.startsWith("/assets/")) return new Response("Not found", { status: 404 });
    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    if (!asset.ok && asset.status !== 304) return response;
    for (const [name, value] of Object.entries(assetHeaders(env.APP_ORIGIN))) {
      response.headers.set(name, value);
    }
    return response;
  },
} satisfies ExportedHandler<Env>;
