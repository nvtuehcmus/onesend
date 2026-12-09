import { describe, expect, it } from "vitest";

import { answer, policyOf } from "../../../shared/frame/__test__/files";
import html from "../plugins/cloudflare/index.html?raw";
import worker from "../plugins/cloudflare/worker";

const env = {
  APP_ORIGIN: "https://onesend.click",
  CHAT_ORIGIN: "",
  TURNSTILE_SITE_KEY: "0x4AAAAAAAkey",
};

const ask = (settings: Partial<typeof env> = {}, path = "/") =>
  answer(worker, html, { ...env, ...settings }, path);

describe("the bot check's page", () => {
  it("gets its settings in the meta tags it reads", async () => {
    const page = await (await ask()).text();
    expect(page).toContain('<meta name="onesend-app-origin" content="https://onesend.click" />');
    expect(page).toContain('<meta name="onesend-site-key" content="0x4AAAAAAAkey" />');
  });

  it("cannot have markup slipped in through a setting", async () => {
    const page = await (await ask({ APP_ORIGIN: 'https://x"><script>alert(1)</script>' })).text();
    expect(page).not.toContain("<script>");
    expect(page).toContain("&quot;&gt;&lt;script&gt;");
  });

  it("may be framed by the app only, and runs no script but its own and the widget's", async () => {
    const policy = policyOf(await ask());
    expect(policy).toMatch(/frame-ancestors https:\/\/onesend\.click$/);
    expect(policy).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  it("may also be framed by the app's pay page in the chat", async () => {
    const policy = policyOf(await ask({ CHAT_ORIGIN: "https://chat.onesend.click" }));
    expect(policy).toMatch(
      /frame-ancestors https:\/\/onesend\.click https:\/\/chat\.onesend\.click$/,
    );
  });

  it("is asked for anew each time, and tells no site where its visitors come from", async () => {
    expect((await ask()).headers.get("cache-control")).toContain("no-cache");
    for (const path of ["/", "/assets/page.js"]) {
      expect((await ask({}, path)).headers.get("referrer-policy")).toBe("no-referrer");
    }
  });
});
