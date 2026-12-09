import { useSyncExternalStore } from "react";

import type { EventParameters } from "../../modules/analytics";
import { analytics } from "../../modules/analytics";
import { configLoaded, useConfig } from "./config";
import { beforeNavigate, isPublic, parseRoute } from "./router";

export type AnalyticsState = "off" | "ask" | "on" | "declined";

export type AnalyticsChoice = "granted" | "denied";

const CHOICE_KEY = "onesend.analytics";

let state: AnalyticsState = "off";
let stopped = false;
const listeners = new Set<() => void>();

function set(next: AnalyticsState): void {
  state = next;
  for (const listener of listeners) listener();
}

function savedChoice(): AnalyticsChoice | null {
  try {
    const saved = localStorage.getItem(CHOICE_KEY);
    if (saved === "granted" || saved === "denied") return saved;
  } catch {}
  return null;
}

function saveChoice(choice: AnalyticsChoice): void {
  try {
    localStorage.setItem(CHOICE_KEY, choice);
  } catch {}
}

export function stopAnalytics(): void {
  if (stopped) return;
  stopped = true;
  analytics?.silence(true);
  set("off");
}

function stopUnlessPublic(pathname: string): void {
  if (!isPublic(parseRoute(pathname))) stopAnalytics();
}

export function startAnalytics(): void {
  if (!analytics) return;
  beforeNavigate(stopUnlessPublic);
  const here = () => stopUnlessPublic(window.location.pathname);
  window.addEventListener("popstate", here, { capture: true });
  here();
  if (stopped) return;
  const choice = savedChoice();
  if (choice === "denied") {
    set("declined");
    return;
  }
  if (choice === "granted") {
    analytics.load();
    set("on");
    return;
  }
  configLoaded().then(
    (config) => {
      if (stopped || state !== "off") return;
      if (config.consentRequired) {
        set("ask");
        return;
      }
      analytics?.load();
      set("on");
    },
    () => undefined,
  );
}

export function chooseAnalytics(choice: AnalyticsChoice): void {
  if (!analytics) return;
  saveChoice(choice);
  if (choice === "denied") {
    analytics.silence(true);
    analytics.consent(false);
    analytics.forget();
    if (!stopped) set("declined");
    return;
  }
  if (stopped) return;
  analytics.silence(false);
  analytics.consent(true);
  analytics.load();
  set("on");
}

export function track(name: string, parameters: EventParameters = {}): void {
  if (state !== "on" || stopped) return;
  analytics?.send(name, parameters);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function analyticsState(): AnalyticsState {
  return state;
}

export function useAnalytics(): AnalyticsState {
  return useSyncExternalStore(subscribe, analyticsState, () => "off");
}

export function useAnalyticsPreference(): "on" | "off" | null {
  const config = useConfig();
  const current = useAnalytics();
  const choice = useSyncExternalStore(subscribe, savedChoice, () => null);
  if (!analytics) return null;
  if (current === "on") return "on";
  if (current === "declined" || current === "ask") return "off";
  if (choice === "granted") return "on";
  if (choice === "denied") return "off";
  if (!config) return null;
  if (config.consentRequired) return "off";
  return "on";
}
