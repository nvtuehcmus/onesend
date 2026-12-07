import { normalizeSessionCode } from "@onesend/shared/protocol";
import { useSyncExternalStore } from "react";

import { PAY_PATH } from "../chat/pay-link";
import type { Locale } from "./i18n";

/** The app has seven kinds of page; a router library would be more code than this file. */
export type PolicyName = "acceptable-use" | "terms" | "privacy";

/** The pages that say what the app is, and how to do with it what people search for. */
export type GuideName = "about" | "phone-to-pc" | "large-files" | "iphone-android" | "text-to-pc";

export type Route =
  | { name: "home" }
  | { name: "p2p" }
  | { name: "session"; code: string }
  | { name: "pay" }
  | { name: "policy"; document: PolicyName }
  | { name: "guide"; guide: GuideName }
  | { name: "not-found" };

/** A page with an address in each language, which search engines may index. */
export type PublicRoute = Extract<Route, { name: "home" | "p2p" | "policy" | "guide" }>;

export const POLICIES: readonly PolicyName[] = ["acceptable-use", "terms", "privacy"];

export const GUIDES: readonly GuideName[] = [
  "about",
  "phone-to-pc",
  "large-files",
  "iphone-android",
  "text-to-pc",
];

/**
 * A guide's address in each language: the words people search for, in their
 * language, without diacritics. The English one sits under `/en` like every
 * English page.
 */
const GUIDE_SLUGS: Record<GuideName, Record<Locale, string>> = {
  about: { vi: "gioi-thieu", en: "about" },
  "phone-to-pc": {
    vi: "chuyen-file-tu-dien-thoai-sang-may-tinh",
    en: "send-files-from-phone-to-pc",
  },
  "large-files": { vi: "gui-file-dung-luong-lon", en: "send-large-files" },
  "iphone-android": {
    vi: "chuyen-file-giua-iphone-va-android",
    en: "share-files-between-iphone-and-android",
  },
  "text-to-pc": { vi: "gui-text-tu-dien-thoai-sang-may-tinh", en: "send-text-from-phone-to-pc" },
};

const P2P_PATH = "/p2p";

/** Every public page, in the order the sitemap lists them. */
export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  { name: "home" },
  { name: "p2p" },
  ...GUIDES.map((guide): PublicRoute => ({ name: "guide", guide })),
  ...POLICIES.map((document): PublicRoute => ({ name: "policy", document })),
];

/** A percent-encoded path part, or null when it is malformed (such as `%` or `%E0%A4%A`). */
function decodePart(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

/**
 * The public pages (home, P2P mode, the guides and the policies) have one address per
 * language: Vietnamese at the bare path, English under `/en`. Search engines
 * index each in its own language, and a link names the language it opens in.
 * Sessions have one address only.
 */
function splitLanguage(pathname: string): { locale: Locale; path: string } {
  if (pathname === "/en" || pathname === "/en/") return { locale: "en", path: "/" };
  if (pathname.startsWith("/en/")) return { locale: "en", path: pathname.slice(3) };
  return { locale: "vi", path: pathname };
}

function parseBare(pathname: string, locale: Locale): Route {
  if (pathname === "/" || pathname === "") return { name: "home" };
  if (pathname === PAY_PATH) return { name: "pay" };
  if (pathname === P2P_PATH || pathname === `${P2P_PATH}/`) return { name: "p2p" };
  const session = /^\/s\/([^/]+)\/?$/.exec(pathname);
  if (session) {
    const code = normalizeSessionCode(decodePart(session[1]!) ?? "");
    if (code) return { name: "session", code };
    return { name: "not-found" };
  }
  const policy = /^\/policy\/([a-z-]+)\/?$/.exec(pathname);
  if (policy && POLICIES.includes(policy[1] as PolicyName)) {
    return { name: "policy", document: policy[1] as PolicyName };
  }
  // A guide answers only to its address in the language of the path.
  const slug = /^\/([a-z0-9-]+)\/?$/.exec(pathname);
  const guide = GUIDES.find((name) => GUIDE_SLUGS[name][locale] === slug?.[1]);
  if (guide) return { name: "guide", guide };
  return { name: "not-found" };
}

export function isPublic(route: Route): route is PublicRoute {
  return ["home", "p2p", "policy", "guide"].includes(route.name);
}

export function parseRoute(pathname: string): Route {
  const { locale, path } = splitLanguage(pathname);
  const route = parseBare(path, locale);
  // Only the public pages exist under /en.
  if (locale === "en" && !isPublic(route)) return { name: "not-found" };
  return route;
}

/** The language a public page's address names; null for pages with one address. */
export function localeOfPath(pathname: string): Locale | null {
  const { locale, path } = splitLanguage(pathname);
  if (!isPublic(parseBare(path, locale))) return null;
  return locale;
}

/** The address of a public page in a language. */
export function pagePath(route: PublicRoute, locale: Locale): string {
  let bare = "/";
  if (route.name === "p2p") bare = P2P_PATH;
  if (route.name === "policy") bare = `/policy/${route.document}`;
  if (route.name === "guide") bare = `/${GUIDE_SLUGS[route.guide][locale]}`;
  if (locale === "vi") return bare;
  if (bare === "/") return "/en";
  return `/en${bare}`;
}

/** The start page's address in a language. */
export function homePath(locale: Locale): string {
  return pagePath({ name: "home" }, locale);
}

/** The address of the same page in another language, or null when the page has one address. */
export function pathInLocale(pathname: string, locale: Locale): string | null {
  const route = parseRoute(pathname);
  if (!isPublic(route)) return null;
  return pagePath(route, locale);
}

const listeners = new Set<() => void>();
const leaving = new Set<(pathname: string) => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

/**
 * Runs `listener` with the next address each time the app is about to move,
 * before the address changes. Returns a function that stops it.
 */
export function beforeNavigate(listener: (pathname: string) => void): () => void {
  leaving.add(listener);
  return () => leaving.delete(listener);
}

/** Moves to another page of the app without reloading. `path` may carry a `#fragment`. */
export function navigate(path: string, options: { replace?: boolean } = {}): void {
  const next = new URL(path, window.location.href).pathname;
  for (const listener of leaving) listener(next);
  if (options.replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  for (const listener of listeners) listener();
  window.scrollTo(0, 0);
}

/** The address a page is rendered for when there is no window: set by the build's prerender. */
let renderedPath = "/";

export function setRenderedPath(path: string): void {
  renderedPath = path;
}

function currentPath(): string {
  return window.location.pathname;
}

/**
 * The page's address. Rendered at build time, a page reads the address it is
 * rendered for; in the browser, hydrating that page reads the same address
 * from the location, so both renders agree.
 */
function serverPath(): string {
  if (typeof window === "undefined") return renderedPath;
  return window.location.pathname;
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, currentPath, serverPath);
}
