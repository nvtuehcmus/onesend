import { describe, expect, it } from "vitest";

import { pageHeaders, withSettings } from "../page";

const BUILT = `<head>
    <meta name="onesend-app-origin" content="" />
    <meta name="onesend-site-key" content="">
  </head>`;

describe("the bot-check page", () => {
  it("gets its settings in the meta tags it reads", () => {
    const html = withSettings(BUILT, {
      appOrigin: "https://onesend.click",
      siteKey: "0x4AAAAAAAkey",
    });
    expect(html).toContain('<meta name="onesend-app-origin" content="https://onesend.click" />');
    expect(html).toContain('<meta name="onesend-site-key" content="0x4AAAAAAAkey" />');
  });

  it("cannot have markup slipped in through a setting", () => {
    const html = withSettings(BUILT, {
      appOrigin: 'https://x"><script>alert(1)</script>',
      siteKey: "k",
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&quot;&gt;&lt;script&gt;");
  });

  it("may be framed by the app only, and runs no script but its own and the widget's", () => {
    const policy = pageHeaders("https://onesend.click", "")["content-security-policy"]!;
    expect(policy).toMatch(/frame-ancestors https:\/\/onesend\.click$/);
    expect(policy).toContain("script-src 'self' https://challenges.cloudflare.com");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  it("may also be framed by the app's pay page in the chat", () => {
    const policy = pageHeaders("https://onesend.click", "https://chat.onesend.click")[
      "content-security-policy"
    ]!;
    expect(policy).toMatch(
      /frame-ancestors https:\/\/onesend\.click https:\/\/chat\.onesend\.click$/,
    );
  });
});
