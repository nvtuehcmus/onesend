import { describe, expect, it } from "vitest";

import template from "../../../index.html?raw";
import { CHAT_ORIGIN } from "../../config/origins";
import { contentSecurityPolicy } from "../headers";
import { build } from "../prerender";

const ORIGIN = "https://send.example.org";

async function filesOf(measurementId: string | null): Promise<Map<string, string>> {
  const built = await build(template, ORIGIN, { measurementId });
  return new Map(built.map(({ file, content }) => [file, content]));
}

const files = await filesOf(null);

interface Page {
  file: string;
  path: string;
  lang: "vi" | "en";
  heading: string;
  image: string;
  data: string[];
}

const HOME_DATA = ["WebSite", "WebApplication"];
const GUIDE_DATA = ["BreadcrumbList", "Article", "FAQPage"];

const PAGES: Page[] = [
  {
    file: "index.html",
    path: "/",
    lang: "vi",
    heading: "Gửi file giữa các máy bằng mã 8 số",
    image: "/og-vi.png",
    data: HOME_DATA,
  },
  {
    file: "en.html",
    path: "/en",
    lang: "en",
    heading: "Send files between devices",
    image: "/og-en.png",
    data: HOME_DATA,
  },
  {
    file: "p2p.html",
    path: "/p2p",
    lang: "vi",
    heading: "Gửi file thẳng sang máy cùng Wi-Fi",
    image: "/og-vi.png",
    data: [],
  },
  {
    file: "en/p2p.html",
    path: "/en/p2p",
    lang: "en",
    heading: "Send files straight to a device on the same Wi-Fi",
    image: "/og-en.png",
    data: [],
  },
  {
    file: "policy/terms.html",
    path: "/policy/terms",
    lang: "vi",
    heading: "Điều khoản dịch vụ",
    image: "/og-vi.png",
    data: [],
  },
  {
    file: "en/policy/terms.html",
    path: "/en/policy/terms",
    lang: "en",
    heading: "Terms of Service",
    image: "/og-en.png",
    data: [],
  },
  {
    file: "policy/privacy.html",
    path: "/policy/privacy",
    lang: "vi",
    heading: "Chính sách quyền riêng tư",
    image: "/og-vi.png",
    data: [],
  },
  {
    file: "en/policy/privacy.html",
    path: "/en/policy/privacy",
    lang: "en",
    heading: "Privacy Policy",
    image: "/og-en.png",
    data: [],
  },
  {
    file: "policy/acceptable-use.html",
    path: "/policy/acceptable-use",
    lang: "vi",
    heading: "Quy định sử dụng",
    image: "/og-vi.png",
    data: [],
  },
  {
    file: "en/policy/acceptable-use.html",
    path: "/en/policy/acceptable-use",
    lang: "en",
    heading: "Acceptable Use Policy",
    image: "/og-en.png",
    data: [],
  },
  {
    file: "gioi-thieu.html",
    path: "/gioi-thieu",
    lang: "vi",
    heading: "Giới thiệu onesend",
    image: "/og/about-vi.png",
    data: ["BreadcrumbList", "AboutPage", "FAQPage"],
  },
  {
    file: "en/about.html",
    path: "/en/about",
    lang: "en",
    heading: "About onesend",
    image: "/og/about-en.png",
    data: ["BreadcrumbList", "AboutPage", "FAQPage"],
  },
  {
    file: "chuyen-file-tu-dien-thoai-sang-may-tinh.html",
    path: "/chuyen-file-tu-dien-thoai-sang-may-tinh",
    lang: "vi",
    heading: "Chuyển file từ điện thoại sang máy tính, không cần cáp",
    image: "/og/phone-to-pc-vi.png",
    data: GUIDE_DATA,
  },
  {
    file: "en/send-files-from-phone-to-pc.html",
    path: "/en/send-files-from-phone-to-pc",
    lang: "en",
    heading: "Send files from your phone to your PC, without a cable",
    image: "/og/phone-to-pc-en.png",
    data: GUIDE_DATA,
  },
  {
    file: "gui-file-dung-luong-lon.html",
    path: "/gui-file-dung-luong-lon",
    lang: "vi",
    heading: "Gửi file dung lượng lớn: 2 GB miễn phí, tới 2 TB khi cần",
    image: "/og/large-files-vi.png",
    data: GUIDE_DATA,
  },
  {
    file: "en/send-large-files.html",
    path: "/en/send-large-files",
    lang: "en",
    heading: "Send large files: 2 GB free, up to 2 TB when you need it",
    image: "/og/large-files-en.png",
    data: GUIDE_DATA,
  },
  {
    file: "chuyen-file-giua-iphone-va-android.html",
    path: "/chuyen-file-giua-iphone-va-android",
    lang: "vi",
    heading: "Chuyển ảnh, video và file giữa iPhone và Android",
    image: "/og/iphone-android-vi.png",
    data: GUIDE_DATA,
  },
  {
    file: "en/share-files-between-iphone-and-android.html",
    path: "/en/share-files-between-iphone-and-android",
    lang: "en",
    heading: "Share photos, videos and files between iPhone and Android",
    image: "/og/iphone-android-en.png",
    data: GUIDE_DATA,
  },
  {
    file: "gui-text-tu-dien-thoai-sang-may-tinh.html",
    path: "/gui-text-tu-dien-thoai-sang-may-tinh",
    lang: "vi",
    heading: "Gửi text, link hay mật khẩu từ điện thoại sang máy tính",
    image: "/og/text-to-pc-vi.png",
    data: GUIDE_DATA,
  },
  {
    file: "en/send-text-from-phone-to-pc.html",
    path: "/en/send-text-from-phone-to-pc",
    lang: "en",
    heading: "Send text, links or passwords from your phone to your PC",
    image: "/og/text-to-pc-en.png",
    data: GUIDE_DATA,
  },
];

const GUIDES = PAGES.filter((page) => page.data.includes("BreadcrumbList"));

function rootOf(html: string): string {
  const start = html.indexOf('<div id="root">') + '<div id="root">'.length;
  return html.slice(start, html.lastIndexOf("</div>"));
}

function decode(text: string): string {
  return text
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");
}

function titleOf(html: string): string {
  return decode(/<title>([^<]*)<\/title>/.exec(html)![1]!);
}

function descriptionOf(html: string): string {
  return decode(/<meta name="description" content="([^"]*)" \/>/.exec(html)![1]!);
}

type Node = Record<string, unknown> & { "@type": string };

function dataOf(html: string): Node[] {
  const scripts = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)];
  if (scripts.length === 0) return [];
  expect(scripts).toHaveLength(1);
  const data = JSON.parse(scripts[0]![1]!) as { "@context": string; "@graph": Node[] };
  expect(data["@context"]).toBe("https://schema.org");
  return data["@graph"];
}

function rulesOf(headers: string): Map<string, string[]> {
  const rules = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of headers.split("\n")) {
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("  ")) {
      current!.push(line.trim());
      continue;
    }
    current = [];
    rules.set(line, current);
  }
  return rules;
}

describe("the prerendered pages", () => {
  it("are the start page, P2P mode, the guides and the policies in each language, with the not-found page, a sitemap, robots.txt, the headers and the redirects", () => {
    const expected = [
      ...PAGES.map((page) => page.file),
      "404.html",
      "sitemap.xml",
      "robots.txt",
      "_headers",
      "_redirects",
    ];
    expect([...files.keys()].sort()).toEqual(expected.sort());
  });

  it("each name their address and language, to the browser and to search engines", () => {
    for (const { file, path, lang, heading, image } of PAGES) {
      const html = files.get(file)!;
      expect(html, file).toContain(`<html lang="${lang}" data-prerendered="${path}">`);
      expect(html.match(/<title>/g), file).toHaveLength(1);
      expect(html, file).toContain(`<link rel="canonical" href="${ORIGIN}${path}" />`);
      expect(html, file).toContain('hreflang="x-default"');
      expect(html, file).toContain(`<meta property="og:url" content="${ORIGIN}${path}" />`);
      expect(html, file).toContain(`<meta property="og:image" content="${ORIGIN}${image}" />`);
      expect(html, file).toContain('<meta name="robots" content="max-image-preview:large" />');
      expect(html, file).toContain('<meta name="twitter:card" content="summary_large_image" />');
      expect(rootOf(html), file).toContain(heading);
      expect(rootOf(html).match(/<h1[\s>]/g), file).toHaveLength(1);
    }
  });

  it("each have a title and a description of their own, of a length a search result shows whole", () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    for (const { file } of PAGES) {
      const html = files.get(file)!;
      const title = titleOf(html);
      const description = descriptionOf(html);
      expect(title.length, `${file}: ${title}`).toBeLessThanOrEqual(60);
      expect(description.length, `${file}: ${description}`).toBeGreaterThanOrEqual(50);
      expect(description.length, `${file}: ${description}`).toBeLessThanOrEqual(160);
      titles.add(title);
      descriptions.add(description);
      expect(html, file).toContain(`<meta property="og:title" content="`);
    }
    expect(titles.size).toBe(PAGES.length);
    expect(descriptions.size).toBe(PAGES.length);
  });

  it("point every language's version at the others", () => {
    const home = files.get("en.html")!;
    expect(home).toContain(`<link rel="alternate" hreflang="vi" href="${ORIGIN}/" />`);
    expect(home).toContain(`<link rel="alternate" hreflang="en" href="${ORIGIN}/en" />`);
    expect(home).toContain(`<link rel="alternate" hreflang="x-default" href="${ORIGIN}/" />`);
    const guide = files.get("gui-file-dung-luong-lon.html")!;
    expect(guide).toContain(
      `<link rel="alternate" hreflang="vi" href="${ORIGIN}/gui-file-dung-luong-lon" />`,
    );
    expect(guide).toContain(
      `<link rel="alternate" hreflang="en" href="${ORIGIN}/en/send-large-files" />`,
    );
    expect(guide).toContain(
      `<link rel="alternate" hreflang="x-default" href="${ORIGIN}/gui-file-dung-luong-lon" />`,
    );
  });

  it("describe themselves in structured data: the site and the app, or a guide with its trail and questions", () => {
    for (const { file, data } of PAGES) {
      expect(
        dataOf(files.get(file)!).map((node) => node["@type"]),
        file,
      ).toEqual(data);
    }
    const [site, app] = dataOf(files.get("en.html")!);
    expect(site).toMatchObject({ url: `${ORIGIN}/`, name: "onesend" });
    expect(app).toMatchObject({
      url: `${ORIGIN}/en`,
      inLanguage: "en",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0" },
    });
  });

  it("give each guide a trail home, its dates, and the same questions the page shows", () => {
    for (const { file, path, lang, heading, image } of GUIDES) {
      const html = files.get(file)!;
      const [trail, page, faq] = dataOf(html);
      let home = `${ORIGIN}/`;
      if (lang === "en") home = `${ORIGIN}/en`;
      expect(trail!.itemListElement, file).toEqual([
        { "@type": "ListItem", position: 1, name: "onesend", item: home },
        expect.objectContaining({ position: 2, item: `${ORIGIN}${path}` }),
      ]);
      expect(page, file).toMatchObject({
        url: `${ORIGIN}${path}`,
        inLanguage: lang,
        image: `${ORIGIN}${image}`,
        description: descriptionOf(html),
      });
      if (page!["@type"] === "Article") {
        expect(page!.headline, file).toBe(heading);
        expect(html, file).toContain('<meta property="og:type" content="article" />');
        expect(html, file).toContain(
          `<meta property="article:published_time" content="${page!.datePublished as string}" />`,
        );
      }
      expect(page!.datePublished, file).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(page!.dateModified! >= page!.datePublished!, file).toBe(true);
      const questions = faq!.mainEntity as { name: string; acceptedAnswer: { text: string } }[];
      expect(questions.length, file).toBeGreaterThanOrEqual(3);
      const root = decode(rootOf(html));
      for (const { name, acceptedAnswer } of questions) {
        expect(root, `${file}: ${name}`).toContain(`>${name}</h3>`);
        expect(acceptedAnswer.text.length, `${file}: ${name}`).toBeGreaterThan(20);
        expect(acceptedAnswer.text, `${file}: ${name}`).not.toMatch(/\]\(|\*\*|`/);
      }
    }
  });

  it("link to the other pages in their own language", () => {
    const english = rootOf(files.get("en.html")!);
    expect(english).toContain('href="/en/policy/terms"');
    expect(english).not.toContain('href="/policy/terms"');
    expect(rootOf(files.get("index.html")!)).toContain('href="/policy/terms"');
    expect(english).toContain('href="/en/send-large-files"');
    expect(english).not.toContain('href="/gui-file-dung-luong-lon"');
    expect(rootOf(files.get("policy/privacy.html")!)).toContain('href="/gui-file-dung-luong-lon"');
    const terms = rootOf(files.get("en/policy/terms.html")!);
    expect(terms).toContain('href="/en/policy/privacy"');
    expect(terms).not.toContain('href="/policy/privacy"');
    const guide = rootOf(files.get("en/send-files-from-phone-to-pc.html")!);
    expect(guide).toContain('href="/en"');
    expect(guide).toContain('href="/en/send-large-files"');
    expect(guide).not.toMatch(/href="\/(?!en)[a-z]/);
  });

  it("link to the source code on GitHub in a new tab, named in their own language", () => {
    const link = '<a href="https://github.com/nvtuehcmus/onesend" target="_blank" rel="noreferrer"';
    expect(rootOf(files.get("index.html")!)).toContain(`${link} aria-label="Mã nguồn trên GitHub"`);
    expect(rootOf(files.get("en/policy/terms.html")!)).toContain(
      `${link} aria-label="Source code on GitHub"`,
    );
  });

  it("hold only the app in the root, and no style attribute the page's policy would refuse", () => {
    for (const [file, html] of files) {
      if (!file.endsWith(".html")) continue;
      expect(html, file).not.toMatch(/\sstyle="/);
      expect(rootOf(html), file).toMatch(/^<div class=/);
    }
  });

  it("are listed in the sitemap, the guides with their date, while sessions and the API stay out of search engines", () => {
    const sitemap = files.get("sitemap.xml")!;
    for (const { path } of PAGES) expect(sitemap).toContain(`<loc>${ORIGIN}${path}</loc>`);
    expect(sitemap.match(/<loc>/g)).toHaveLength(PAGES.length);
    expect(sitemap.match(/<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/g)).toHaveLength(GUIDES.length);
    expect(sitemap).toContain(`<loc>${ORIGIN}/en/send-large-files</loc>\n    <lastmod>`);
    const robots = files.get("robots.txt")!;
    expect(robots).toContain("Disallow: /s/");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });

  it("refuse a template that has lost one of its markers", async () => {
    const broken = template.replace('<div id="root"></div>', "<main></main>");
    await expect(build(broken, ORIGIN)).rejects.toThrow(/exactly once/);
  });
});

describe("the not-found page", () => {
  const html = files.get("404.html")!;

  it("is the app's own, saying so", () => {
    expect(titleOf(html)).toBe("Không tìm thấy trang — onesend");
    expect(rootOf(html)).toContain('<span class="rubber">Hoàn về người gửi</span>');
    expect(rootOf(html)).toMatch(/<h1[^>]*>Không tìm thấy trang<\/h1>/);
    expect(rootOf(html)).toContain('href="/policy/terms"');
  });

  it("keeps out of search engines and names no address, so the app draws itself anew", () => {
    expect(html).toContain('<meta name="robots" content="noindex" />');
    expect(html).toContain('<html lang="vi">');
    expect(html).not.toContain("data-prerendered");
    for (const tag of [
      'rel="canonical"',
      'rel="alternate"',
      'property="og:',
      'name="description"',
      "application/ld+json",
    ]) {
      expect(html, tag).not.toContain(tag);
    }
  });
});

describe("the redirects file", () => {
  it("sends the pages only the browser draws the start page, the fixed address first", () => {
    const rules = files
      .get("_redirects")!
      .split("\n")
      .filter((line) => line !== "" && !line.startsWith("#"));
    expect(rules).toEqual(["/pay / 200", "/s/:code / 200", "/s/:code/ / 200"]);
  });
});

describe("the headers file", () => {
  it("keeps every page from being rewritten on the way, and a session's page out of search engines", () => {
    const rules = rulesOf(files.get("_headers")!);
    for (const { path } of PAGES) {
      if (path.startsWith("/en/") || path.startsWith("/policy/")) continue;
      expect(rules.get(path), path).toEqual(["Cache-Control: no-cache, no-transform"]);
    }
    expect(rules.get("/en/*")).toEqual(["Cache-Control: no-cache, no-transform"]);
    expect(rules.get("/policy/*")).toEqual(["Cache-Control: no-cache, no-transform"]);
    expect(rules.get("/index.html")).toEqual(["Cache-Control: no-cache, no-transform"]);
    expect(rules.get("/s/*")).toEqual([
      "Cache-Control: no-cache, no-transform",
      "X-Robots-Tag: noindex, nofollow",
    ]);
    expect(rules.get("/assets/*")).toEqual([
      "Cache-Control: public, max-age=0, stale-while-revalidate=31536000",
    ]);
    expect(rules.get("/sw.js")).toEqual([
      "Cache-Control: no-cache",
      "Service-Worker-Allowed: /dl/",
    ]);
  });

  it("gives the pay page a policy in place of the site's, which lets the chat frame it", () => {
    expect(rulesOf(files.get("_headers")!).get("/pay")).toEqual([
      "! Content-Security-Policy",
      `Content-Security-Policy: ${contentSecurityPolicy(false, CHAT_ORIGIN)}`,
      "Cache-Control: no-cache, no-transform",
      "X-Robots-Tag: noindex, nofollow",
    ]);
    const chat = "https://chat.example.org";
    expect(contentSecurityPolicy(false, chat)).toContain(`; frame-ancestors 'self' ${chat}`);
    expect(contentSecurityPolicy(false)).toMatch(/; frame-ancestors 'self'$/);
  });

  it("without a property, allows no script and no connection but the site's own", () => {
    const headers = files.get("_headers")!;
    expect(headers).not.toContain("google");
    const policy = rulesOf(headers)
      .get("/*")!
      .find((line) => line.startsWith("Content-Security-Policy:"))!;
    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval';");
    expect(policy).toContain("connect-src 'self';");
  });

  it("with a property, lets the public pages load Google's tag, and keeps a session's page from it", async () => {
    const measured = await filesOf("G-TEST1234");
    const rules = rulesOf(measured.get("_headers")!);
    const policy = rules.get("/*")!.find((line) => line.startsWith("Content-Security-Policy:"))!;
    expect(policy).toContain(
      "script-src 'self' 'wasm-unsafe-eval' https://www.googletagmanager.com;",
    );
    expect(policy).toContain("https://*.google-analytics.com");
    const session = rules
      .get("/s/*")!
      .filter((line) => line.startsWith("Content-Security-Policy:"));
    expect(session).toHaveLength(1);
    expect(session[0]).not.toContain("google");
    expect(session[0]).toContain("script-src 'self' 'wasm-unsafe-eval';");
    for (const { file } of PAGES) expect(measured.get(file), file).toBe(files.get(file));
  });
});
