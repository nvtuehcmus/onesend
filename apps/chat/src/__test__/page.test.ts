import { describe, expect, it } from "vitest";

import { assetHeaders, pageHeaders, withSettings } from "../page";

const SETTINGS = {
  appOrigin: "https://onesend.click",
  script: "https://widget.stepx.vn/chatbot-widget.iife.js",
  api: "https://chat.api.stepx.vn",
  agent: "agent-1",
  channel: "channel-1",
};

const BUILT = `<head>
    <meta name="onesend-app-origin" content="" />
    <meta name="onesend-chat-script" content="" />
    <meta name="onesend-chat-api" content="">
    <meta name="onesend-chat-agent" content="" />
    <meta name="onesend-chat-channel" content="" />
  </head>`;

describe("the chat's page", () => {
  it("gets its settings in the meta tags it reads", () => {
    const html = withSettings(BUILT, SETTINGS);
    for (const [name, value] of [
      ["onesend-app-origin", SETTINGS.appOrigin],
      ["onesend-chat-script", SETTINGS.script],
      ["onesend-chat-api", SETTINGS.api],
      ["onesend-chat-agent", SETTINGS.agent],
      ["onesend-chat-channel", SETTINGS.channel],
    ]) {
      expect(html).toContain(`<meta name="${name}" content="${value}" />`);
    }
  });

  it("may be framed by the app only, frames the app only, and runs no script but its own and the chat's", () => {
    const policy = pageHeaders(SETTINGS)["content-security-policy"]!;
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self' https://widget.stepx.vn;");
    expect(policy).toContain("connect-src https://chat.api.stepx.vn;");
    expect(policy).toContain("frame-src https://onesend.click;");
    expect(policy).toMatch(/frame-ancestors https:\/\/onesend\.click$/);
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  it("is asked for anew each time, its files never again", () => {
    expect(pageHeaders(SETTINGS)["cache-control"]).toContain("no-cache");
    expect(assetHeaders()["cache-control"]).toContain("immutable");
  });
});
