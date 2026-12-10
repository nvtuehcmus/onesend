import { normalizeSessionCode } from "@onesend/server/protocol";
import { useSyncExternalStore } from "react";

import { PAY_PATH } from "../../modules/chat";
import type { Locale } from "./i18n";

export type PolicyName = "acceptable-use" | "terms" | "privacy";

export type GuideName = "about" | "phone-to-pc" | "large-files" | "iphone-android" | "text-to-pc";

export type Route =
  | { name: "home" }
  | { name: "p2p" }
  | { name: "session"; code: string }
  | { name: "pay" }
  | { name: "policy"; document: PolicyName }
  | { name: "guide"; guide: GuideName }
  | { name: "not-found" };

export type PublicRoute = Extract<Route, { name: "home" | "p2p" | "policy" | "guide" }>;

export type AppRoute = Exclude<Route, PublicRoute | { name: "not-found" }>;

export const POLICIES: readonly PolicyName[] = ["acceptable-use", "terms", "privacy"];

export const GUIDES: readonly GuideName[] = [
  "about",
  "phone-to-pc",
  "large-files",
  "iphone-android",
  "text-to-pc",
];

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

export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  { name: "home" },
  { name: "p2p" },
  ...GUIDES.map((guide): PublicRoute => ({ name: "guide", guide })),
  ...POLICIES.map((document): PublicRoute => ({ name: "policy", document })),
];

// The addresses of the pages only the browser draws, as `_redirects` patterns, the ones with
// no placeholder first. No file is built for them: the build sends them the start page's HTML,
// which the app replaces, while any other address with no file is answered with 404.
export const APP_PATHS: Record<AppRoute["name"], readonly string[]> = {
  pay: [PAY_PATH],
  session: ["/s/:code", "/s/:code/"],
};

function decodePart(part: string): string | null {
  try {
    return decodeURIComponent(part);
  } catch {
    return null;
  }
}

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
  if (locale === "en" && !isPublic(route)) return { name: "not-found" };
  return route;
}

export function localeOfPath(pathname: string): Locale | null {
  const { locale, path } = splitLanguage(pathname);
  if (!isPublic(parseBare(path, locale))) return null;
  return locale;
}

export function pagePath(route: PublicRoute, locale: Locale): string {
  let bare = "/";
  if (route.name === "p2p") bare = P2P_PATH;
  if (route.name === "policy") bare = `/policy/${route.document}`;
  if (route.name === "guide") bare = `/${GUIDE_SLUGS[route.guide][locale]}`;
  if (locale === "vi") return bare;
  if (bare === "/") return "/en";
  return `/en${bare}`;
}

export function homePath(locale: Locale): string {
  return pagePath({ name: "home" }, locale);
}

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

export function beforeNavigate(listener: (pathname: string) => void): () => void {
  leaving.add(listener);
  return () => leaving.delete(listener);
}

export function navigate(path: string, options: { replace?: boolean } = {}): void {
  const next = new URL(path, window.location.href).pathname;
  for (const listener of leaving) listener(next);
  if (options.replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  for (const listener of listeners) listener();
  window.scrollTo(0, 0);
}

let renderedPath = "/";

export function setRenderedPath(path: string): void {
  renderedPath = path;
}

function currentPath(): string {
  return window.location.pathname;
}

function serverPath(): string {
  if (typeof window === "undefined") return renderedPath;
  return window.location.pathname;
}

export function usePathname(): string {
  return useSyncExternalStore(subscribe, currentPath, serverPath);
}
