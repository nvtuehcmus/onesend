import type { ConfigResponse } from "@onesend/shared/contract";
import { useSyncExternalStore } from "react";

import { api } from "./api";

/**
 * The instance's public configuration (limits, the bot check, the paid plan),
 * fetched once and shared by every page that needs it.
 */

let config: ConfigResponse | null = null;
let loading = false;
const listeners = new Set<() => void>();

function load(): void {
  if (loading || config) return;
  loading = true;
  api.config().then(
    (value) => {
      config = value;
      for (const listener of listeners) listener();
    },
    () => {
      // Try again the next time a page asks.
      loading = false;
    },
  );
}

/** The configuration, for code outside the pages: resolves once it has loaded. */
export function configLoaded(): Promise<ConfigResponse> {
  if (config) return Promise.resolve(config);
  return new Promise((resolve) => {
    const listener = () => {
      if (!config) return;
      listeners.delete(listener);
      resolve(config);
    };
    listeners.add(listener);
    load();
  });
}

/** Null until the configuration has loaded. */
export function useConfig(): ConfigResponse | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      load();
      return () => listeners.delete(listener);
    },
    () => config,
    // Rendered at build time, and hydrated, before the configuration has loaded.
    () => null,
  );
}
