import type { ChatSettings } from "./page";
import { assetHeaders, pageHeaders, withSettings } from "./page";

/**
 * Serves the chat's page at `/` and its own files under `/assets/`, and
 * nothing else. The page is the build of apps/web/chat.html (served by the
 * assets binding at `/chat`); its settings come from this Worker's variables.
 */
export default {
  async fetch(request, env): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    }
    const url = new URL(request.url);

    if (url.pathname === "/") {
      const page = await env.ASSETS.fetch(new URL("/chat", url));
      if (!page.ok) return new Response("Not found", { status: 404 });
      const settings: ChatSettings = {
        appOrigin: env.APP_ORIGIN,
        script: env.STEPX_SCRIPT,
        api: env.STEPX_API,
        agent: env.STEPX_AGENT,
        channel: env.STEPX_CHANNEL,
      };
      let body: string | null = withSettings(await page.text(), settings);
      if (request.method === "HEAD") body = null;
      return new Response(body, { headers: pageHeaders(settings) });
    }

    if (!url.pathname.startsWith("/assets/")) return new Response("Not found", { status: 404 });
    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    if (!asset.ok && asset.status !== 304) return response;
    for (const [name, value] of Object.entries(assetHeaders())) response.headers.set(name, value);
    return response;
  },
} satisfies ExportedHandler<Env>;
