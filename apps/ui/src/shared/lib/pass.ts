import type { OrderResponse, PassView } from "@onesend/server/contract";
import { ApiErrorCode, formatPassKey, normalizePassKey } from "@onesend/server/contract";
import { useSyncExternalStore } from "react";

import { api } from "./api";
import { deviceLabel } from "./device";
import { isApiError } from "./errors";
import { clearPass, clearPendingOrder, loadPass, loadPendingOrder, savePass } from "./store";

export type PassState =
  | { status: "loading" }
  | { status: "none" }
  | { status: "ready"; key: string; token: string; view: PassView }
  | { status: "unknown"; key: string; token: string };

const LOADING: PassState = { status: "loading" };
let state: PassState = LOADING;
const listeners = new Set<() => void>();

function set(next: PassState): void {
  state = next;
  for (const listener of listeners) listener();
}

export function usePass(): PassState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => LOADING,
  );
}

let pages: BroadcastChannel | null = null;

export function followPass(): void {
  pages = new BroadcastChannel("onesend-pass");
  pages.onmessage = () => void refreshPass();
}

export function activePassToken(): string | null {
  if (state.status === "ready" && state.view.state === "active") return state.token;
  return null;
}

export async function refreshPass(): Promise<void> {
  const stored = await loadPass().catch(() => null);
  if (!stored) {
    set({ status: "none" });
    return;
  }
  try {
    set({ status: "ready", ...stored, view: await api.pass(stored.token) });
  } catch (error) {
    if (isApiError(error, ApiErrorCode.ticketInvalid)) {
      await clearPass().catch(() => undefined);
      set({ status: "none" });
    } else {
      set({ status: "unknown", ...stored });
    }
  }
}

export async function activatePass(key: string, label: string): Promise<void> {
  const { token, pass } = await api.activatePass(key, label);
  const shown = formatPassKey(normalizePassKey(key) ?? key);
  await savePass({ key: shown, token });
  set({ status: "ready", key: shown, token, view: pass });
  pages?.postMessage(null);
}

export async function signOutPass(): Promise<void> {
  if (state.status === "ready") {
    const own = state.view.devices.find((device) => device.current);
    if (own) await api.revokePassDevice(own.id, { token: state.token });
  }
  await clearPass();
  set({ status: "none" });
  pages?.postMessage(null);
}

async function switchToKey(key: string): Promise<void> {
  const wanted = normalizePassKey(key) ?? key;
  let previous: { token: string; deviceId: string } | null = null;
  if (state.status === "ready") {
    if ((normalizePassKey(state.key) ?? state.key) === wanted) return;
    const here = state.view.devices.find((device) => device.current);
    if (here) previous = { token: state.token, deviceId: here.id };
  }
  await activatePass(key, deviceLabel());
  if (previous) {
    api.revokePassDevice(previous.deviceId, { token: previous.token }).catch(() => undefined);
  }
}

let finishing: { orderId: string; done: Promise<void> } | null = null;

export function finishOrder(order: OrderResponse): Promise<void> {
  if (finishing?.orderId === order.orderId) return finishing.done;
  const done = (async () => {
    await switchToKey(order.key);
    await clearPendingOrder();
  })();
  finishing = { orderId: order.orderId, done };
  done.catch(() => {
    if (finishing?.done === done) finishing = null;
  });
  return done;
}

export async function resumePendingOrder(): Promise<void> {
  const order = await loadPendingOrder().catch(() => null);
  if (!order) return;
  try {
    const { state: orderState } = await api.orderStatus(order.orderId);
    if (orderState === "paid") await finishOrder(order);
  } catch (error) {
    if (isApiError(error, ApiErrorCode.notFound)) await clearPendingOrder().catch(() => undefined);
  }
}
