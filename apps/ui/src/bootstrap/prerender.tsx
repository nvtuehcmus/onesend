import { StrictMode } from "react";
import { prerender } from "react-dom/static";

import { MEASUREMENT_ID } from "../config/measurement";
import type { Guide } from "../features/guide/documents";
import { GUIDE_DOCUMENTS, guideHeading, guideQuestions } from "../features/guide/documents";
import type { Locale } from "../shared/lib/i18n";
import { LOCALES, setRenderedLocale, translate } from "../shared/lib/i18n";
import type { PublicRoute } from "../shared/lib/router";
import {
  APP_PATHS,
  homePath,
  pagePath,
  PUBLIC_ROUTES,
  setRenderedPath,
} from "../shared/lib/router";
import { App } from "./app";
import { pageHead } from "./head";
import { headersFile } from "./headers";

const DEFAULT_LOCALE: Locale = "vi";

// The not-found page is drawn for the address its file is also served at: no route has it.
const NOT_FOUND_PATH = "/404";

const OG_LOCALE: Record<Locale, string> = { en: "en_US", vi: "vi_VN" };

export interface BuiltFile {
  file: string;
  content: string;
}

export interface BuildOptions {
  measurementId?: string | null;
}

function fileOf(path: string): string {
  if (path === "/") return "index.html";
  return `${path.slice(1)}.html`;
}

function attribute(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function replaceOnce(text: string, marker: string, replacement: string): string {
  const at = text.indexOf(marker);
  if (at === -1 || text.indexOf(marker, at + 1) !== -1) {
    throw new Error(`index.html must contain ${marker} exactly once`);
  }
  return text.slice(0, at) + replacement + text.slice(at + marker.length);
}

function jsonScript(data: unknown): string {
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  return `<script type="application/ld+json">${json}</script>`;
}

export function imageOf(route: PublicRoute, locale: Locale): string {
  if (route.name === "guide") return `/og/${route.guide}-${locale}.png`;
  return `/og-${locale}.png`;
}

function alternates(route: PublicRoute, origin: string): { hreflang: string; href: string }[] {
  const links: { hreflang: string; href: string }[] = LOCALES.map((locale) => ({
    hreflang: locale,
    href: `${origin}${pagePath(route, locale)}`,
  }));
  links.push({ hreflang: "x-default", href: `${origin}${pagePath(route, DEFAULT_LOCALE)}` });
  return links;
}

function structuredData(
  route: PublicRoute,
  locale: Locale,
  origin: string,
  description: string,
): Record<string, unknown> | null {
  const url = `${origin}${pagePath(route, locale)}`;
  if (route.name === "home") {
    return {
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "WebSite",
          "@id": `${origin}/#website`,
          url: `${origin}/`,
          name: "onesend",
          inLanguage: [...LOCALES],
        },
        {
          "@type": "WebApplication",
          name: "onesend",
          url,
          description,
          inLanguage: locale,
          applicationCategory: "UtilitiesApplication",
          operatingSystem: "Any",
          browserRequirements: "Requires JavaScript",
          isAccessibleForFree: true,
          offers: { "@type": "Offer", price: "0", priceCurrency: "VND" },
        },
      ],
    };
  }
  if (route.name !== "guide") return null;
  const guide = GUIDE_DOCUMENTS[locale][route.guide];
  const graph: unknown[] = [
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "onesend", item: `${origin}${homePath(locale)}` },
        {
          "@type": "ListItem",
          position: 2,
          name: translate(locale, `guide.label.${route.guide}`),
          item: url,
        },
      ],
    },
  ];
  const publisher = { "@type": "Organization", name: "onesend", url: `${origin}/` };
  let page: Record<string, unknown> = { "@type": "Article", headline: guideHeading(guide) };
  if (route.guide === "about") page = { "@type": "AboutPage", name: guide.title };
  graph.push({
    ...page,
    description,
    url,
    mainEntityOfPage: url,
    inLanguage: locale,
    datePublished: guide.published,
    dateModified: guide.updated,
    image: `${origin}${imageOf(route, locale)}`,
    author: publisher,
    publisher,
  });
  const questions = guideQuestions(guide, locale);
  if (questions.length > 0) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: questions.map(({ question, answer }) => ({
        "@type": "Question",
        name: question,
        acceptedAnswer: { "@type": "Answer", text: answer },
      })),
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

function headOf(route: PublicRoute, locale: Locale, origin: string): string {
  const path = pagePath(route, locale);
  const { title, description } = pageHead(route, locale);
  const url = `${origin}${path}`;
  let guide: Guide | null = null;
  if (route.name === "guide") guide = GUIDE_DOCUMENTS[locale][route.guide];
  let type = "website";
  if (route.name === "guide" && route.guide !== "about") type = "article";
  let imageAlt = `onesend — ${translate(locale, "home.title")}`;
  if (guide) imageAlt = `onesend — ${guideHeading(guide)}`;

  const tags = [
    `<title>${attribute(title)}</title>`,
    `<meta name="description" content="${attribute(description)}" />`,
    `<meta name="robots" content="max-image-preview:large" />`,
    `<link rel="canonical" href="${url}" />`,
    ...alternates(route, origin).map(
      ({ hreflang, href }) => `<link rel="alternate" hreflang="${hreflang}" href="${href}" />`,
    ),
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:site_name" content="onesend" />`,
    `<meta property="og:title" content="${attribute(title)}" />`,
    `<meta property="og:description" content="${attribute(description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:locale" content="${OG_LOCALE[locale]}" />`,
    ...LOCALES.filter((other) => other !== locale).map(
      (other) => `<meta property="og:locale:alternate" content="${OG_LOCALE[other]}" />`,
    ),
    `<meta property="og:image" content="${origin}${imageOf(route, locale)}" />`,
    `<meta property="og:image:width" content="1200" />`,
    `<meta property="og:image:height" content="630" />`,
    `<meta property="og:image:alt" content="${attribute(imageAlt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
  ];
  if (guide && type === "article") {
    tags.push(
      `<meta property="article:published_time" content="${guide.published}" />`,
      `<meta property="article:modified_time" content="${guide.updated}" />`,
    );
  }
  const data = structuredData(route, locale, origin, description);
  if (data) tags.push(jsonScript(data));
  return tags.join("\n    ");
}

interface Drawing {
  path: string;
  locale: Locale;
  head: string;
  // Whether the app takes this HTML over at its address (main.tsx and public/boot.js) or
  // throws it away and draws the page itself.
  takenOver: boolean;
}

async function draw(template: string, { path, locale, head, takenOver }: Drawing): Promise<string> {
  setRenderedPath(path);
  setRenderedLocale(locale);
  const { prelude } = await prerender(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  const rendered = await new Response(prelude).text();
  const hints = /^(?:<link rel="preload"[^>]*\/>)*/.exec(rendered)![0];
  const body = rendered.slice(hints.length);
  let opening = `<html lang="${locale}">`;
  if (takenOver) opening = `<html lang="${locale}" data-prerendered="${path}">`;
  let html = replaceOnce(template, `<html lang="${DEFAULT_LOCALE}">`, opening);
  html = replaceOnce(html, "<title>onesend</title>", `${head}${hints}`);
  return replaceOnce(html, '<div id="root"></div>', `<div id="root">${body}</div>`);
}

export async function renderPage(
  template: string,
  route: PublicRoute,
  locale: Locale,
  origin: string,
): Promise<string> {
  const path = pagePath(route, locale);
  return draw(template, { path, locale, head: headOf(route, locale, origin), takenOver: true });
}

// The page sent with status 404 for an address that has no file (`not_found_handling` in
// apps/server/wrangler.jsonc). It is no address's own page, so it names none, and the app
// draws itself anew, in the language the visitor reads.
async function renderNotFound(template: string): Promise<string> {
  const locale = DEFAULT_LOCALE;
  const { title } = pageHead({ name: "not-found" }, locale);
  const head = [`<title>${attribute(title)}</title>`, '<meta name="robots" content="noindex" />'];
  return draw(template, {
    path: NOT_FOUND_PATH,
    locale,
    head: head.join("\n    "),
    takenOver: false,
  });
}

function sitemap(origin: string): string {
  const entries = PUBLIC_ROUTES.flatMap((route) =>
    LOCALES.map((locale) => {
      const lines = ["  <url>", `    <loc>${origin}${pagePath(route, locale)}</loc>`];
      if (route.name === "guide") {
        lines.push(`    <lastmod>${GUIDE_DOCUMENTS[locale][route.guide].updated}</lastmod>`);
      }
      for (const { hreflang, href } of alternates(route, origin)) {
        lines.push(`    <xhtml:link rel="alternate" hreflang="${hreflang}" href="${href}" />`);
      }
      lines.push("  </url>");
      return lines.join("\n");
    }),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">',
    ...entries,
    "</urlset>",
    "",
  ].join("\n");
}

function robots(origin: string): string {
  return [
    "User-agent: *",
    "Disallow: /s/",
    "Disallow: /api/",
    "Allow: /api/config",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

function redirects(): string {
  const lines = [
    "# Written by the build from APP_PATHS (apps/ui/src/shared/lib/router.ts): edit that, not this.",
    "",
  ];
  for (const path of Object.values(APP_PATHS).flat()) lines.push(`${path} / 200`);
  lines.push("");
  return lines.join("\n");
}

export async function build(
  template: string,
  origin: string,
  { measurementId = MEASUREMENT_ID }: BuildOptions = {},
): Promise<BuiltFile[]> {
  const files: BuiltFile[] = [];
  const paths: string[] = [];
  for (const route of PUBLIC_ROUTES) {
    for (const locale of LOCALES) {
      const path = pagePath(route, locale);
      paths.push(path);
      const content = await renderPage(template, route, locale, origin);
      files.push({ file: fileOf(path), content });
    }
  }
  files.push({ file: "404.html", content: await renderNotFound(template) });
  files.push({ file: "sitemap.xml", content: sitemap(origin) });
  files.push({ file: "robots.txt", content: robots(origin) });
  files.push({ file: "_headers", content: headersFile(paths, measurementId !== null) });
  files.push({ file: "_redirects", content: redirects() });
  return files;
}
