import { OrderResponse } from "@onesend/server/contract";
import type { Bytes } from "@onesend/server/protocol";

import type { SessionHandle } from "../../modules/transfer";
import { forgetUploadRecords } from "./upload-records";

const DATABASE = "onesend";
const STORE = "sessions";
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
  noticeAccepted: boolean;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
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

const held = new Map<string, StoredSession>();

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

export async function forgetSession(code: string): Promise<void> {
  held.delete(code);
  await run("readwrite", (store) => store.delete(code));
  await forgetUploadRecords(code).catch(() => undefined);
}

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

const PENDING_ORDER_RECORD = "pending-order";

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
