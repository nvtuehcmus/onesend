import { describe, expect, it } from "vitest";

import { assetHeaders, pageHeaders, withSettings } from "../page";

describe("the PDF viewer's page", () => {
  it("gets the app's origin in the meta tag it reads", () => {
    const html = withSettings(
      `<head><meta name="onesend-app-origin" content="" /></head>`,
      "https://onesend.click",
    );
    expect(html).toContain('<meta name="onesend-app-origin" content="https://onesend.click" />');
  });

  it("may be framed by the app only, and reaches no other origin", () => {
    for (const headers of [
      pageHeaders("https://onesend.click"),
      assetHeaders("https://onesend.click"),
    ]) {
      const policy = headers["content-security-policy"]!;
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'");
      expect(policy).toContain("connect-src 'self'");
      expect(policy).toContain("frame-ancestors https://onesend.click");
      expect(policy).not.toContain("'unsafe-eval'");
      expect(policy).not.toContain("unsafe-inline");
      expect(policy).not.toContain("*");
    }
  });

  it("is asked for anew each time, its files never again", () => {
    expect(pageHeaders("https://onesend.click")["cache-control"]).toContain("no-cache");
    expect(assetHeaders("https://onesend.click")["cache-control"]).toContain("immutable");
  });
});
