import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { formatBytes, formatDuration, percent } from "../format";
import { LOCALES, MESSAGE_KEYS, translate } from "../i18n";
import { Markdown } from "../markdown";
import {
  APP_PATHS,
  GUIDES,
  homePath,
  isPublic,
  localeOfPath,
  pagePath,
  parseRoute,
  pathInLocale,
  PUBLIC_ROUTES,
} from "../router";

const UNITS = { day: "d", hour: "h", minute: "min", second: "s" };

// How Workers Static Assets reads a `_redirects` pattern: `*` is anything, `:name` one part of
// the path, and the pattern spans the whole path.
function matches(pattern: string, path: string): boolean {
  const parts = pattern
    .split("*")
    .map((part) => part.replace(/[-/\\^$+?.()|[\]{}]/g, "\\$&").replace(/:[A-Za-z]\w*/g, "[^/]+"));
  return new RegExp(`^${parts.join(".*")}$`).test(path);
}

function drawnInBrowser(path: string): boolean {
  return Object.values(APP_PATHS).some((patterns) =>
    patterns.some((pattern) => matches(pattern, path)),
  );
}

describe("formatting", () => {
  it("writes sizes in binary multiples", () => {
    expect(formatBytes(0, "en")).toBe("0 B");
    expect(formatBytes(1023, "en")).toBe("1,023 B");
    expect(formatBytes(1536, "en")).toBe("1.5 KB");
    expect(formatBytes(2 * 1024 ** 3, "en")).toBe("2 GB");
    expect(formatBytes(1536, "vi")).toBe("1,5 KB");
  });

  it("writes durations with their two largest units, dropping a zero second unit", () => {
    expect(formatDuration(86_400_000, UNITS)).toBe("1 d");
    expect(formatDuration(86_400_000 - 1000, UNITS)).toBe("23 h 59 min");
    expect(formatDuration(90_000, UNITS)).toBe("1 min 30 s");
    expect(formatDuration(45_000, UNITS)).toBe("45 s");
    expect(formatDuration(0, UNITS)).toBe("0 s");
    expect(formatDuration(-5, UNITS)).toBe("0 s");
  });

  it("clamps percentages", () => {
    expect(percent(1, 4)).toBe(25);
    expect(percent(9, 4)).toBe(100);
    expect(percent(0, 0)).toBe(0);
  });
});

describe("translations", () => {
  it("use the same placeholders in every language", () => {
    const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of MESSAGE_KEYS) {
      const reference = placeholders(translate("en", key));
      for (const locale of LOCALES) {
        expect(placeholders(translate(locale, key)), `${locale}: ${key}`).toEqual(reference);
      }
    }
  });

  it("fill placeholders and leave no empty text", () => {
    expect(translate("en", "files.count", { count: "2" })).toBe("Files · 2");
    expect(translate("vi", "files.count", { count: "2" })).toBe("File · 2");
    for (const locale of LOCALES) {
      for (const key of MESSAGE_KEYS) expect(translate(locale, key).trim()).not.toBe("");
    }
  });
});

describe("routes", () => {
  it("recognise the pages of the app", () => {
    expect(parseRoute("/")).toEqual({ name: "home" });
    expect(parseRoute("/p2p")).toEqual({ name: "p2p" });
    expect(parseRoute("/p2p/")).toEqual({ name: "p2p" });
    expect(parseRoute("/s/12345678")).toEqual({ name: "session", code: "12345678" });
    expect(parseRoute("/policy/privacy")).toEqual({ name: "policy", document: "privacy" });
  });

  it("refuse anything else", () => {
    for (const path of ["/s/1234", "/s/01234567", "/policy/secrets", "/admin", "/s/12345678/x"]) {
      expect(parseRoute(path), path).toEqual({ name: "not-found" });
    }
  });

  it("treat a malformed escape as not found instead of throwing", () => {
    for (const path of ["/s/%", "/s/%ff", "/s/%E0%A4%A"]) {
      expect(parseRoute(path), path).toEqual({ name: "not-found" });
    }
  });

  it("give each public page an address per language, Vietnamese at the bare one", () => {
    expect(parseRoute("/en")).toEqual({ name: "home" });
    expect(parseRoute("/en/")).toEqual({ name: "home" });
    expect(parseRoute("/en/policy/terms")).toEqual({ name: "policy", document: "terms" });
    for (const path of ["/", "/policy/terms"]) expect(localeOfPath(path), path).toBe("vi");
    for (const path of ["/en", "/en/policy/terms"]) expect(localeOfPath(path), path).toBe("en");
    expect(homePath("en")).toBe("/en");
    expect(homePath("vi")).toBe("/");
    expect(pagePath({ name: "policy", document: "privacy" }, "en")).toBe("/en/policy/privacy");
    expect(pathInLocale("/en/policy/terms", "vi")).toBe("/policy/terms");
    expect(pathInLocale("/", "en")).toBe("/en");
    expect(pathInLocale("/en", "en")).toBe("/en");
  });

  it("give each guide the words of its own language, and nothing at the other's", () => {
    expect(parseRoute("/gioi-thieu")).toEqual({ name: "guide", guide: "about" });
    expect(parseRoute("/en/about")).toEqual({ name: "guide", guide: "about" });
    expect(parseRoute("/gui-file-dung-luong-lon")).toEqual({ name: "guide", guide: "large-files" });
    expect(parseRoute("/en/send-large-files/")).toEqual({ name: "guide", guide: "large-files" });
    expect(localeOfPath("/gioi-thieu")).toBe("vi");
    expect(localeOfPath("/en/about")).toBe("en");
    expect(pathInLocale("/gioi-thieu", "en")).toBe("/en/about");
    expect(pathInLocale("/en/share-files-between-iphone-and-android", "vi")).toBe(
      "/chuyen-file-giua-iphone-va-android",
    );
    for (const path of [
      "/about",
      "/en/gioi-thieu",
      "/send-large-files",
      "/en/gui-file-dung-luong-lon",
    ]) {
      expect(parseRoute(path), path).toEqual({ name: "not-found" });
      expect(localeOfPath(path), path).toBeNull();
    }
  });

  it("list every public page once, each with an address per language that leads back to it", () => {
    expect(PUBLIC_ROUTES).toHaveLength(2 + GUIDES.length + 3);
    const addresses = new Set<string>();
    for (const route of PUBLIC_ROUTES) {
      expect(isPublic(route)).toBe(true);
      for (const locale of ["vi", "en"] as const) {
        const path = pagePath(route, locale);
        expect(parseRoute(path), path).toEqual(route);
        expect(localeOfPath(path), path).toBe(locale);
        addresses.add(path);
      }
    }
    expect(addresses.size).toBe(PUBLIC_ROUTES.length * 2);
    expect(isPublic({ name: "session", code: "12345678" })).toBe(false);
    expect(isPublic({ name: "not-found" })).toBe(false);
  });

  it("keep one address for a session, and no English copy of anything else", () => {
    expect(localeOfPath("/s/12345678")).toBeNull();
    expect(pathInLocale("/s/12345678", "en")).toBeNull();
    for (const path of [
      "/en/s/12345678",
      "/en/admin",
      "/en/en",
      "/english",
      "/en/policy/secrets",
    ]) {
      expect(parseRoute(path), path).toEqual({ name: "not-found" });
      expect(localeOfPath(path), path).toBeNull();
    }
  });

  it("send the start page's HTML to the pages only the browser draws, and to nothing else", () => {
    for (const [name, patterns] of Object.entries(APP_PATHS)) {
      for (const pattern of patterns) {
        expect(parseRoute(pattern.replace(":code", "12345678")).name, pattern).toBe(name);
      }
    }
    for (const path of ["/s/12345678", "/s/12345678/", "/s/1234%205678", "/s/1234-5678", "/pay"]) {
      expect(isPublic(parseRoute(path)), path).toBe(false);
      expect(parseRoute(path), path).not.toEqual({ name: "not-found" });
      expect(drawnInBrowser(path), path).toBe(true);
    }
    for (const path of [
      "/s",
      "/s/",
      "/s/12345678/x",
      "/pay/",
      "/en/pay",
      "/en/s/12345678",
      "/khong-co-trang-nay",
      "/_next/static/media/463dafcda517f24f-s.p.woff",
    ]) {
      expect(parseRoute(path), path).toEqual({ name: "not-found" });
      expect(drawnInBrowser(path), path).toBe(false);
    }
    // A pattern cannot read a code, so a malformed one gets the app, which says it is not found.
    expect(drawnInBrowser("/s/abc")).toBe(true);
    expect(parseRoute("/s/abc")).toEqual({ name: "not-found" });
  });
});

describe("markdown", () => {
  it("renders the subset the policies use", () => {
    const html = renderToStaticMarkup(
      <Markdown source={"# Title\n\nSome **bold** and `code`.\n\n- one\n- two\n\n> Draft."} />,
    );
    expect(html).toContain("<h1");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain("<blockquote");
  });

  it("never turns text into markup or into a script link", () => {
    const html = renderToStaticMarkup(
      <Markdown
        source={
          "<script>alert(1)</script>\n\n[click](javascript:alert(1)) and [ok](https://example.org/a)"
        }
      />,
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("javascript:");
    expect(html).toContain('href="https://example.org/a"');
  });
});
