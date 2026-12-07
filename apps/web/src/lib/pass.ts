import type { OrderResponse, PassView } from "@onesend/shared/contract";
import { ApiErrorCode, formatPassKey, normalizePassKey } from "@onesend/shared/contract";
import { useSyncExternalStore } from "react";

import { api } from "./api";
import { deviceLabel } from "./device";
import { isApiError } from "./errors";
import { clearPass, clearPendingOrder, loadPass, loadPendingOrder, savePass } from "./store";

/**
 * The plan key this browser is active on, shared by every part of the app
 * that shows or uses it: the header's button, the start page, session creation.
 */
export type PassState =
  | { status: "loading" }
  | { status: "none" }
  | { status: "ready"; key: string; token: string; view: PassView }
  /** The key is kept here, but the server could not be asked about it. */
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
    // Rendered at build time, and hydrated, before the key has been looked up.
    () => LOADING,
  );
}

/** The app's other pages open in this browser, one of which may be the pay page in the chat. */
let pages: BroadcastChannel | null = null;

/** On start: a key that another page of the app makes active, or signs out of, changes here as well. */
export function followPass(): void {
  pages = new BroadcastChannel("onesend-pass");
  pages.onmessage = () => void refreshPass();
}

/** This device's token for its key, when the key is active: what a new session is created with. */
export function activePassToken(): string | null {
  if (state.status === "ready" && state.view.state === "active") return state.token;
  return null;
}

/** Reads the key this browser keeps and asks the server where it stands. */
export async function refreshPass(): Promise<void> {
  const stored = await loadPass().catch(() => null);
  if (!stored) {
    set({ status: "none" });
    return;
  }
  try {
    set({ status: "ready", ...stored, view: await api.pass(stored.token) });
  } catch (error) {
    // Signed out from another device: forget the key here too.
    if (isApiError(error, ApiErrorCode.ticketInvalid)) {
      await clearPass().catch(() => undefined);
      set({ status: "none" });
    } else {
      set({ status: "unknown", ...stored });
    }
  }
}

/** Makes a key active on this browser and keeps it. */
export async function activatePass(key: string, label: string): Promise<void> {
  const { token, pass } = await api.activatePass(key, label);
  const shown = formatPassKey(normalizePassKey(key) ?? key);
  await savePass({ key: shown, token });
  set({ status: "ready", key: shown, token, view: pass });
  pages?.postMessage(null);
}

/** Signs this browser out of its key, on the server too when it can be reached, and forgets the key. */
export async function signOutPass(): Promise<void> {
  if (state.status === "ready") {
    const own = state.view.devices.find((device) => device.current);
    if (own) await api.revokePassDevice(own.id, { token: state.token });
  }
  await clearPass();
  set({ status: "none" });
  pages?.postMessage(null);
}

/**
 * Makes a key this browser just bought active here. The key the browser held
 * before keeps working on the person's other devices; this device leaves it,
 * as far as the server can be reached.
 */
async function switchToKey(key: string): Promise<void> {
  const wanted = normalizePassKey(key) ?? key;
  let previous: { token: string; deviceId: string } | null = null;
  if (state.status === "ready") {
    // Already active here: nothing to do.
    if ((normalizePassKey(state.key) ?? state.key) === wanted) return;
    const here = state.view.devices.find((device) => device.current);
    if (here) previous = { token: state.token, deviceId: here.id };
  }
  await activatePass(key, deviceLabel());
  // Best effort: the old key keeps its place on this device otherwise, which only takes one of its slots.
  if (previous) {
    api.revokePassDevice(previous.deviceId, { token: previous.token }).catch(() => undefined);
  }
}

/** The order being finished here, so that a second caller waits for it instead of starting again. */
let finishing: { orderId: string; done: Promise<void> } | null = null;

/** Makes the key of a paid order active here, and forgets the order this browser kept for it. */
export function finishOrder(order: OrderResponse): Promise<void> {
  if (finishing?.orderId === order.orderId) return finishing.done;
  const done = (async () => {
    await switchToKey(order.key);
    await clearPendingOrder();
  })();
  finishing = { orderId: order.orderId, done };
  // A failed attempt may be tried again.
  done.catch(() => {
    if (finishing?.done === done) finishing = null;
  });
  return done;
}

/**
 * On start: the transfer for an order this browser keeps may have arrived
 * while no page showed it. Its key then becomes active here. An order the
 * server no longer keeps is forgotten.
 */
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
