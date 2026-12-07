import { useSyncExternalStore } from "react";

import { configLoaded, useConfig } from "./config";
import { MEASUREMENT_ID } from "./measurement";
import { beforeNavigate, isPublic, parseRoute } from "./router";

/**
 * Google Analytics 4, on the public pages only (the start page, the guides
 * and the policies), and only when the build names a property
 * (src/lib/measurement.ts).
 *
 * - A document that opens on any other page (a session, an unknown address)
 *   never loads Google's tag; the server's policy for `/s/*` refuses it too
 *   (src/headers.ts). When the app moves from a public page to another kind,
 *   the tag is told to send nothing more, before the address changes, and it
 *   stays silent until the document is closed: a session's address, code and
 *   files never reach it. Its script is still in the page by then; the threat
 *   model says what that means.
 * - Where the law asks for consent first (the server tells from the visitor's
 *   country: the EEA, the UK, Switzerland, or a country it cannot tell),
 *   nothing loads until the visitor allows it. Elsewhere it loads, and the
 *   privacy page turns it off. The choice is kept in this browser.
 * - Google signals and ad personalisation are off, and ad storage is denied.
 */

export type AnalyticsState =
  /** No property, not a public page, stopped, or not decided yet. */
  | "off"
  /** Waiting for the visitor's answer in the banner. */
  | "ask"
  /** The tag is loaded and measuring. */
  | "on"
  /** The visitor said no, in the banner or on the privacy page. */
  | "declined";

export type AnalyticsChoice = "granted" | "denied";

const CHOICE_KEY = "onesend.analytics";

/** How long Google's cookies last: 13 months, not renewed on each visit. */
const COOKIE_SECONDS = 13 * 30 * 24 * 60 * 60;

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

let state: AnalyticsState = "off";
/** A page that is not public was opened in this document. */
let stopped = false;
let loaded = false;
const listeners = new Set<() => void>();

function set(next: AnalyticsState): void {
  state = next;
  for (const listener of listeners) listener();
}

function savedChoice(): AnalyticsChoice | null {
  try {
    const saved = localStorage.getItem(CHOICE_KEY);
    if (saved === "granted" || saved === "denied") return saved;
  } catch {
    // Storage is blocked: nothing was chosen here.
  }
  return null;
}

function saveChoice(choice: AnalyticsChoice): void {
  try {
    localStorage.setItem(CHOICE_KEY, choice);
  } catch {
    // The choice holds for this page only.
  }
}

/** Google's queue: gtag.js reads each call's `arguments` object, as its own snippet passes it. */
function gtag(..._args: unknown[]): void {
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer!.push(arguments);
}

/** Silences the tag (Google's documented switch); it may be lifted only by the visitor's choice. */
function silence(id: string, silent: boolean): void {
  (window as unknown as Record<string, boolean>)[`ga-disable-${id}`] = silent;
}

function load(id: string): void {
  if (loaded) return;
  loaded = true;
  window.dataLayer = window.dataLayer ?? [];
  gtag("consent", "default", {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
    analytics_storage: "granted",
  });
  gtag("js", new Date());
  gtag("config", id, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    cookie_expires: COOKIE_SECONDS,
    cookie_update: false,
  });
  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.append(script);
}

/** Deletes Google's cookies (`_ga`, `_ga_…`) from this site, wherever the tag set them. */
function removeCookies(): void {
  const names = document.cookie
    .split(";")
    .map((cookie) => cookie.split("=")[0]!.trim())
    .filter((name) => name === "_ga" || name.startsWith("_ga_"));
  const host = window.location.hostname;
  const parts = host.split(".");
  const domains = [""];
  for (let index = 0; index < parts.length - 1; index += 1) {
    domains.push(`; Domain=.${parts.slice(index).join(".")}`);
  }
  for (const name of names) {
    for (const domain of domains) document.cookie = `${name}=; Max-Age=0; Path=/${domain}`;
  }
}

/** For good, in this document: a page that is not public is being opened. */
function stop(): void {
  if (stopped) return;
  stopped = true;
  if (MEASUREMENT_ID) silence(MEASUREMENT_ID, true);
  set("off");
}

/**
 * Decides, once and before the app renders, whether this document measures.
 * From then on, a move to a page that is not public stops it first.
 */
export function startAnalytics(): void {
  const id = MEASUREMENT_ID;
  if (!id) return;
  beforeNavigate((pathname) => {
    if (!isPublic(parseRoute(pathname))) stop();
  });
  if (!isPublic(parseRoute(window.location.pathname))) {
    stop();
    return;
  }
  const choice = savedChoice();
  if (choice === "denied") {
    set("declined");
    return;
  }
  if (choice === "granted") {
    load(id);
    set("on");
    return;
  }
  configLoaded().then(
    (config) => {
      // Stopped meanwhile, or the visitor chose on the privacy page already.
      if (stopped || state !== "off") return;
      if (config.consentRequired) {
        set("ask");
        return;
      }
      load(id);
      set("on");
    },
    () => undefined,
  );
}

/** The visitor's answer, from the banner or the privacy page. */
export function chooseAnalytics(choice: AnalyticsChoice): void {
  const id = MEASUREMENT_ID;
  if (!id) return;
  saveChoice(choice);
  if (choice === "denied") {
    silence(id, true);
    if (loaded) gtag("consent", "update", { analytics_storage: "denied" });
    removeCookies();
    if (!stopped) set("declined");
    return;
  }
  if (stopped) return;
  silence(id, false);
  if (loaded) gtag("consent", "update", { analytics_storage: "granted" });
  load(id);
  set("on");
}

/**
 * Sends an event, while measuring. Its parameters say what kind of thing
 * happened, never which: no code, no name, nothing a visitor typed.
 */
export function track(
  name: string,
  parameters: Record<string, string | number | boolean> = {},
): void {
  if (state !== "on" || stopped) return;
  gtag("event", name, parameters);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Where measuring stands in this document. */
export function analyticsState(): AnalyticsState {
  return state;
}

export function useAnalytics(): AnalyticsState {
  return useSyncExternalStore(
    subscribe,
    analyticsState,
    // Rendered at build time, and hydrated, before anything is decided.
    () => "off",
  );
}

/**
 * Whether this browser measures, as the privacy page states it: the
 * visitor's choice, or what applies without one. Null when this build has
 * no analytics, or before it is known.
 */
export function useAnalyticsPreference(): "on" | "off" | null {
  const config = useConfig();
  const current = useAnalytics();
  const choice = useSyncExternalStore(subscribe, savedChoice, () => null);
  if (!MEASUREMENT_ID) return null;
  if (current === "on") return "on";
  if (current === "declined" || current === "ask") return "off";
  if (choice === "granted") return "on";
  if (choice === "denied") return "off";
  if (!config) return null;
  if (config.consentRequired) return "off";
  return "on";
}

/** Whether this build measures at all. */
export const ANALYTICS_ENABLED = MEASUREMENT_ID !== null;
