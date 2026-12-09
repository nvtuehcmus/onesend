import type { Files } from "../serve";

export function answer<Env>(
  worker: { fetch(request: Request, env: Env & { ASSETS: Files }): Promise<Response> },
  html: string,
  env: Env,
  path: string,
  method = "GET",
): Promise<Response> {
  const built = new Map([
    ["/", html],
    ["/assets/page.js", "run();"],
  ]);
  const files: Files = {
    fetch(input) {
      let url = input;
      if (url instanceof Request) url = new URL(url.url);
      const file = built.get(url.pathname);
      if (file === undefined) return Promise.resolve(new Response(null, { status: 404 }));
      return Promise.resolve(new Response(file));
    },
  };
  const request = new Request(new URL(path, "https://frame.example"), { method });
  return worker.fetch(request, { ...env, ASSETS: files });
}

export function policyOf(response: Response): string {
  return response.headers.get("content-security-policy") ?? "";
}
