import { OrderResponse } from "@onesend/shared/contract";
import type { Bytes } from "@onesend/shared/protocol";
import type { SessionHandle } from "../transfer";

import { forgetUploadRecords } from "./upload-records";

/**
 * What this browser remembers about the sessions it is in, so a reload does
 * not throw the person out. Kept in IndexedDB because it can hold a
 * non-extractable CryptoKey: script on the page can use the session key but
 * cannot read its bytes.
 *
 * Not every browser can store one: the web view of an app may have nowhere to
 * keep a CryptoKey, or no storage at all. So the page holds its sessions
 * itself as well, and in such a browser they last as long as the page.
 */

const DATABASE = "onesend";
const STORE = "sessions";
/** The plan key this browser holds, if any: one record. */
const PASS_STORE = "pass";
const PASS_RECORD = "current";

interface StoredSession {
  code: string;
  ticket: string;
  role: "owner" | "member";
  kind: "password" | "link" | "open";
  key: CryptoKey;
  linkSecret: Bytes | null;
  expiresAt: number;
  /** The recipient notice was shown and accepted on this device. */
  noticeAccepted: boolean;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Version 2 added the plan key's store; a browser at version 1 keeps its sessions.
    const request = indexedDB.open(DATABASE, 2);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) {
        database.createObjectStore(STORE, { keyPath: "code" });
      }
      if (!database.objectStoreNames.contains(PASS_STORE)) {
        database.createObjectStore(PASS_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB is not available"));
  });
}

async function run<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
  storeName: string = STORE,
): Promise<T> {
  const database = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(database.transaction(storeName, mode).objectStore(storeName));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
    });
  } finally {
    database.close();
  }
}

/** The sessions this page is in, by code. */
const held = new Map<string, StoredSession>();

/** Holds a session here, and stores it if the browser can. */
async function keep(record: StoredSession): Promise<void> {
  held.set(record.code, record);
  await run("readwrite", (store) => store.put(record)).catch(() => undefined);
}

async function find(code: string): Promise<StoredSession | undefined> {
  return (
    held.get(code) ??
    ((await run("readonly", (store) => store.get(code))) as StoredSession | undefined)
  );
}

export async function saveSession(handle: SessionHandle, noticeAccepted = false): Promise<void> {
  await keep({
    code: handle.code,
    ticket: handle.ticket,
    role: handle.role,
    kind: handle.kind,
    key: handle.sessionKey.base,
    linkSecret: handle.linkSecret,
    expiresAt: handle.expiresAt,
    noticeAccepted,
  });
}

export async function loadSession(
  code: string,
): Promise<{ handle: SessionHandle; noticeAccepted: boolean } | null> {
  const record = await find(code);
  if (!record) return null;
  if (record.expiresAt <= Date.now()) {
    await forgetSession(code);
    return null;
  }
  return {
    noticeAccepted: record.noticeAccepted,
    handle: {
      code: record.code,
      ticket: record.ticket,
      role: record.role,
      kind: record.kind,
      sessionKey: { base: record.key },
      linkSecret: record.linkSecret,
      expiresAt: record.expiresAt,
    },
  };
}

export async function acceptNotice(code: string): Promise<void> {
  const record = await find(code);
  if (record) await keep({ ...record, noticeAccepted: true });
}

/** Removes everything this browser holds about a session, key included. */
export async function forgetSession(code: string): Promise<void> {
  held.delete(code);
  await run("readwrite", (store) => store.delete(code));
  // And what it kept to resume its uploads there, which is of no use now.
  await forgetUploadRecords(code).catch(() => undefined);
}

/** Sessions this browser is in and that have not expired, newest expiry first. */
export async function listSessions(): Promise<
  { code: string; role: "owner" | "member"; expiresAt: number }[]
> {
  const records = (await run("readonly", (store) => store.getAll())) as StoredSession[];
  const now = Date.now();
  const live: StoredSession[] = [];
  for (const record of records) {
    if (record.expiresAt > now) live.push(record);
    else await forgetSession(record.code);
  }
  return live
    .sort((a, b) => b.expiresAt - a.expiresAt)
    .map(({ code, role, expiresAt }) => ({ code, role, expiresAt }));
}

// ── The plan key ────────────────────────────────────────────────────────────

/**
 * The plan key this browser is active on: the key itself, so the person can
 * see and copy it here, and this device's token for it. Both are bearer
 * secrets for the plan only; neither can open a session or read a file.
 */
export interface StoredPass {
  key: string;
  token: string;
}

export async function savePass(pass: StoredPass): Promise<void> {
  await run("readwrite", (store) => store.put(pass, PASS_RECORD), PASS_STORE);
}

export async function loadPass(): Promise<StoredPass | null> {
  const record = (await run("readonly", (store) => store.get(PASS_RECORD), PASS_STORE)) as
    StoredPass | undefined;
  return record ?? null;
}

export async function clearPass(): Promise<void> {
  await run("readwrite", (store) => store.delete(PASS_RECORD), PASS_STORE);
}

// ── An order waiting for its transfer ───────────────────────────────────────

/** Kept beside the plan key, in the same store: one record. */
const PENDING_ORDER_RECORD = "pending-order";

/**
 * An order paid by bank transfer whose money has not arrived yet, with the
 * key it buys. Kept so that closing the page loses neither the key nor the
 * wait: the key becomes active here once the money arrives.
 */
export async function savePendingOrder(order: OrderResponse): Promise<void> {
  await run("readwrite", (store) => store.put(order, PENDING_ORDER_RECORD), PASS_STORE);
}

export async function loadPendingOrder(): Promise<OrderResponse | null> {
  const record: unknown = await run(
    "readonly",
    (store) => store.get(PENDING_ORDER_RECORD),
    PASS_STORE,
  );
  const parsed = OrderResponse.safeParse(record);
  if (!parsed.success) return null;
  return parsed.data;
}

export async function clearPendingOrder(): Promise<void> {
  await run("readwrite", (store) => store.delete(PENDING_ORDER_RECORD), PASS_STORE);
}
