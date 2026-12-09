import { describe, expect, it } from "vitest";

import { answer, policyOf } from "../../../shared/frame/__test__/files";
import html from "../plugins/stepx/index.html?raw";
import worker from "../plugins/stepx/worker";
import { readPayLink } from "../ports/chat.port";

const env = {
  APP_ORIGIN: "https://onesend.click",
  STEPX_SCRIPT: "https://widget.stepx.vn/chatbot-widget.iife.js",
  STEPX_API: "https://chat.api.stepx.vn",
  STEPX_AGENT: "agent-1",
  STEPX_CHANNEL: "channel-1",
};

const ask = (path: string, method?: string) => answer(worker, html, env, path, method);

describe("the chat's page", () => {
  it("gets its settings in the meta tags it reads", async () => {
    const page = await (await ask("/")).text();
    for (const [name, value] of [
      ["onesend-app-origin", env.APP_ORIGIN],
      ["onesend-chat-script", env.STEPX_SCRIPT],
      ["onesend-chat-api", env.STEPX_API],
      ["onesend-chat-agent", env.STEPX_AGENT],
      ["onesend-chat-channel", env.STEPX_CHANNEL],
    ]) {
      expect(page).toContain(`<meta name="${name}" content="${value}" />`);
    }
  });

  it("may be framed by the app only, frames the app only, and runs no script but its own and the chat's", async () => {
    const policy = policyOf(await ask("/"));
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self' https://widget.stepx.vn;");
    expect(policy).toContain("connect-src https://chat.api.stepx.vn;");
    expect(policy).toContain("frame-src https://onesend.click;");
    expect(policy).toMatch(/frame-ancestors https:\/\/onesend\.click$/);
    expect(policy).not.toContain("unsafe-eval");
    expect(policy).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  it("is asked for anew each time, its files never again", async () => {
    expect((await ask("/")).headers.get("cache-control")).toContain("no-cache");
    expect((await ask("/assets/page.js")).headers.get("cache-control")).toContain("immutable");
  });

  it("is all its Worker serves, with its files", async () => {
    expect((await ask("/assets/gone.js")).status).toBe(404);
    expect((await ask("/assets/gone.js")).headers.get("cache-control")).toBeNull();
    expect((await ask("/pay")).status).toBe(404);
    expect((await ask("/", "POST")).status).toBe(405);
    const head = await ask("/", "HEAD");
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
  });
});

describe("a pay link", () => {
  it("says what is paid for, and in which conversation", () => {
    expect(readPayLink("#plus=SX7K2M9QH4")).toEqual({ what: "plus", chat: "SX7K2M9QH4" });
    expect(readPayLink("#gift=SX7K2M9QH4")).toEqual({ what: "gift", chat: "SX7K2M9QH4" });
  });

  it("does without the conversation", () => {
    expect(readPayLink("#plus")).toEqual({ what: "plus", chat: "" });
  });

  it("is told from everything else", () => {
    for (const hash of ["", "#", "#house=SX7K2M9QH4", "#cGx1cw"]) {
      expect(readPayLink(hash), hash).toBeNull();
    }
  });
});
