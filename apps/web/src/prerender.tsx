import { StrictMode } from "react";
import { renderToString } from "react-dom/server";

import { App } from "./app";
import type { Guide } from "./features/guide/documents";
import { GUIDE_DOCUMENTS, guideHeading, guideQuestions } from "./features/guide/documents";
import { pageHead } from "./head";
import { headersFile } from "./headers";
import type { Locale } from "./lib/i18n";
import { LOCALES, setRenderedLocale, translate } from "./lib/i18n";
import { MEASUREMENT_ID } from "./lib/measurement";
import type { PublicRoute } from "./lib/router";
import { homePath, pagePath, PUBLIC_ROUTES, setRenderedPath } from "./lib/router";

/**
 * Build-time rendering of the public pages: the start page, the guides and
 * the policies, in each language. Search engines and link previews read the
 * page itself, and a visitor sees it before the script has run; the script
 * then takes it over as it stands (src/main.tsx). scripts/prerender.mjs runs
 * this on the built index.html and writes the files, with the sitemap,
 * robots.txt and the headers file (src/headers.ts).
 *
 * Vietnamese pages sit at the bare address and English ones under `/en`.
 * Sessions are never rendered here: the server answers their addresses with
 * the start page's HTML, which public/boot.js keeps hidden.
 */

/** The language of the bare address, and the one a search engine is sent to by default. */
const DEFAULT_LOCALE: Locale = "vi";

const OG_LOCALE: Record<Locale, string> = { en: "en_US", vi: "vi_VN" };

export interface BuiltFile {
  /** Where the file goes, relative to the build's output folder. */
  file: string;
  content: string;
}

export interface BuildOptions {
  /** The Google Analytics property the pages are measured into; null for none. */
  measurementId?: string | null;
}

/** The file a page is served from: Workers Static Assets serve `/en` from `en.html`. */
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

/** Replaces the one occurrence of `marker`; the template changing under the build is an error. */
function replaceOnce(text: string, marker: string, replacement: string): string {
  const at = text.indexOf(marker);
  if (at === -1 || text.indexOf(marker, at + 1) !== -1) {
    throw new Error(`index.html must contain ${marker} exactly once`);
  }
  return text.slice(0, at) + replacement + text.slice(at + marker.length);
}

/** Structured data in its element. With no `<` inside, nothing in the data can close it. */
function jsonScript(data: unknown): string {
  const json = JSON.stringify(data).replaceAll("<", "\\u003c");
  return `<script type="application/ld+json">${json}</script>`;
}

/** The picture a shared link shows, 1200×630 (scripts/share-images.mjs draws them). */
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

/**
 * What search engines read about a page besides its tags, in schema.org terms:
 * the site and the app on the start page; the trail, the article (or the
 * about page) and its questions on a guide. The policies say nothing more.
 */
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
        { "@type": "ListItem", position: 2, name: guide.label, item: url },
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
    // A search result may show the page's picture large.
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

/** One page: the app rendered at its address, in its language, into the template. */
export function renderPage(
  template: string,
  route: PublicRoute,
  locale: Locale,
  origin: string,
): string {
  const path = pagePath(route, locale);
  setRenderedPath(path);
  setRenderedLocale(locale);
  const rendered = renderToString(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  // React puts preloads for the page's first images ahead of it. They belong
  // in the head, not in the element the app takes over.
  const hints = /^(?:<link rel="preload"[^>]*\/>)*/.exec(rendered)![0];
  const body = rendered.slice(hints.length);
  let html = replaceOnce(
    template,
    `<html lang="${DEFAULT_LOCALE}">`,
    `<html lang="${locale}" data-prerendered="${path}">`,
  );
  html = replaceOnce(html, "<title>onesend</title>", `${headOf(route, locale, origin)}${hints}`);
  return replaceOnce(html, '<div id="root"></div>', `<div id="root">${body}</div>`);
}

function sitemap(origin: string): string {
  const entries = PUBLIC_ROUTES.flatMap((route) =>
    LOCALES.map((locale) => {
      const lines = ["  <url>", `    <loc>${origin}${pagePath(route, locale)}</loc>`];
      // Only the guides carry the date they last changed in substance.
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
    // A session's page is private and short-lived; the API answers the app only.
    "Disallow: /s/",
    "Disallow: /api/",
    // Except the public configuration, which the start page shows (its limits).
    "Allow: /api/config",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
}

/** Every file the prerender writes, from the built index.html and the site's origin. */
export function build(
  template: string,
  origin: string,
  { measurementId = MEASUREMENT_ID }: BuildOptions = {},
): BuiltFile[] {
  const files: BuiltFile[] = [];
  const paths: string[] = [];
  for (const route of PUBLIC_ROUTES) {
    for (const locale of LOCALES) {
      const path = pagePath(route, locale);
      paths.push(path);
      files.push({ file: fileOf(path), content: renderPage(template, route, locale, origin) });
    }
  }
  files.push({ file: "sitemap.xml", content: sitemap(origin) });
  files.push({ file: "robots.txt", content: robots(origin) });
  files.push({ file: "_headers", content: headersFile(paths, measurementId !== null) });
  return files;
}
