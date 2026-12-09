import type { ConfigResponse } from "@onesend/server/contract";
import { useSyncExternalStore } from "react";

import { api } from "./api";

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
      loading = false;
    },
  );
}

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

export function useConfig(): ConfigResponse | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      load();
      return () => listeners.delete(listener);
    },
    () => config,
    () => null,
  );
}
