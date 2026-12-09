import { describe, expect, it } from "vitest";

import { answer, policyOf } from "../../../shared/frame/__test__/files";
import html from "../plugins/pdfjs/index.html?raw";
import worker from "../plugins/pdfjs/worker";
import { fromView, pdfZoom } from "../ports/pdf-viewer.port";

const ask = (path: string) => answer(worker, html, { APP_ORIGIN: "https://onesend.click" }, path);

describe("the PDF viewer's page", () => {
  it("gets the app's origin in the meta tag it reads", async () => {
    const page = await (await ask("/")).text();
    expect(page).toContain('<meta name="onesend-app-origin" content="https://onesend.click" />');
  });

  it("may be framed by the app only, and reaches no other origin", async () => {
    for (const path of ["/", "/assets/page.js"]) {
      const policy = policyOf(await ask(path));
      expect(policy).toContain("default-src 'none'");
      expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'");
      expect(policy).toContain("connect-src 'self'");
      expect(policy).toContain("frame-ancestors https://onesend.click");
      expect(policy).not.toContain("'unsafe-eval'");
      expect(policy).not.toContain("unsafe-inline");
      expect(policy).not.toContain("*");
    }
  });

  it("is asked for anew each time, its files never again", async () => {
    expect((await ask("/")).headers.get("cache-control")).toContain("no-cache");
    expect((await ask("/assets/page.js")).headers.get("cache-control")).toContain("immutable");
  });
});

const SIZE = 1000;

describe("what the PDF viewer's page may say", () => {
  it("asks for bytes of the PDF, and for nothing past its end", () => {
    expect(fromView({ type: "read", start: 0, end: 10 }, SIZE)).toEqual({
      type: "read",
      start: 0,
      end: 10,
    });
    expect(fromView({ type: "read", start: 990, end: SIZE }, SIZE)).not.toBeNull();
    for (const [start, end] of [
      [0, SIZE + 1],
      [10, 10],
      [10, 5],
      [-1, 5],
      [0.5, 5],
      [0, Infinity],
      ["0", "5"],
      [Number.NaN, 5],
    ]) {
      expect(fromView({ type: "read", start, end }, SIZE), `${start}–${end}`).toBeNull();
    }
  });

  it("tells where the reader is", () => {
    expect(fromView({ type: "opened", pages: 12 }, SIZE)).toEqual({ type: "opened", pages: 12 });
    expect(fromView({ type: "at", page: 3 }, SIZE)).toEqual({ type: "at", page: 3 });
    expect(fromView({ type: "zoom", zoom: 2 }, SIZE)).toEqual({ type: "zoom", zoom: 2 });
    expect(fromView({ type: "leave" }, SIZE)).toEqual({ type: "leave" });
    expect(fromView({ type: "opened", pages: "<b>12</b>" }, SIZE)).toBeNull();
    expect(fromView({ type: "at", page: 0 }, SIZE)).toBeNull();
    expect(fromView({ type: "zoom", zoom: Number.NaN }, SIZE)).toBeNull();
  });

  it("is not believed about anything else, nor with anything added", () => {
    for (const data of [null, undefined, "read", 7, [], {}, { type: "key" }, { type: {} }]) {
      expect(fromView(data, SIZE)).toBeNull();
    }
    expect(fromView({ type: "leave", to: "https://example.com" }, SIZE)).toEqual({ type: "leave" });
    expect(fromView({ type: "picture", jpeg: "data:" }, SIZE)).toBeNull();
  });

  it("keeps the zoom in its range", () => {
    expect(pdfZoom(0.01)).toBe(0.5);
    expect(pdfZoom(1.25)).toBe(1.25);
    expect(pdfZoom(900)).toBe(4);
  });
});
