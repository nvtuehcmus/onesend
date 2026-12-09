import type { Bytes } from "@onesend/server/protocol";

const DATABASE = "onesend-uploads";
const UPLOADS = "uploads";
const DIGESTS = "digests";
const HANDLES = "handles";

export interface UploadRecord {
  code: string;
  fileId: string;
  name: string;
  size: number;
  modified: number;
  type: string;
  chunkSize: number;
  chunks: number;
  handleKept: boolean;
}

interface DigestRecord {
  code: string;
  fileId: string;
  index: number;
  digest: Bytes;
}

interface HandleRecord {
  code: string;
  fileId: string;
  handle: FileSystemFileHandle;
}

function under(...prefix: string[]): IDBKeyRange {
  return IDBKeyRange.bound(prefix, [...prefix, []]);
}

let connection: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(UPLOADS)) {
        database.createObjectStore(UPLOADS, { keyPath: ["code", "fileId"] });
      }
      if (!database.objectStoreNames.contains(DIGESTS)) {
        database.createObjectStore(DIGESTS, { keyPath: ["code", "fileId", "index"] });
      }
      if (!database.objectStoreNames.contains(HANDLES)) {
        database.createObjectStore(HANDLES, { keyPath: ["code", "fileId"] });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        connection = null;
      };
      database.onclose = () => {
        connection = null;
      };
      resolve(database);
    };
    request.onerror = () => {
      connection = null;
      reject(request.error ?? new Error("IndexedDB is not available"));
    };
  });
  return connection;
}

async function transact<T>(
  stores: string[],
  mode: IDBTransactionMode,
  work: (transaction: IDBTransaction) => IDBRequest<T> | null,
): Promise<T | undefined> {
  const database = await open();
  return new Promise<T | undefined>((resolve, reject) => {
    const transaction = database.transaction(stores, mode);
    const request = work(transaction);
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction failed"));
  });
}

export async function saveUploadRecord(
  record: UploadRecord,
  handle: FileSystemFileHandle | null,
): Promise<UploadRecord> {
  if (handle) {
    const kept: UploadRecord = { ...record, handleKept: true };
    const stored: HandleRecord = { code: record.code, fileId: record.fileId, handle };
    try {
      await transact([HANDLES, UPLOADS], "readwrite", (transaction) => {
        transaction.objectStore(HANDLES).put(stored);
        return transaction.objectStore(UPLOADS).put(kept);
      });
      return kept;
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "DataCloneError")) throw error;
    }
  }
  const kept: UploadRecord = { ...record, handleKept: false };
  await transact([UPLOADS], "readwrite", (transaction) =>
    transaction.objectStore(UPLOADS).put(kept),
  );
  return kept;
}

export async function saveChunkDigest(
  code: string,
  fileId: string,
  index: number,
  digest: Bytes,
): Promise<void> {
  const record: DigestRecord = { code, fileId, index, digest };
  await transact([DIGESTS], "readwrite", (transaction) =>
    transaction.objectStore(DIGESTS).put(record),
  );
}

export async function loadUploadRecords(code: string): Promise<UploadRecord[]> {
  const records = await transact([UPLOADS], "readonly", (transaction) =>
    transaction.objectStore(UPLOADS).getAll(under(code)),
  );
  return (records ?? []) as UploadRecord[];
}

export async function loadUploadRecord(code: string, fileId: string): Promise<UploadRecord | null> {
  const record = await transact<UploadRecord | undefined>([UPLOADS], "readonly", (transaction) =>
    transaction.objectStore(UPLOADS).get([code, fileId]),
  );
  return record ?? null;
}

export async function loadFileHandle(
  code: string,
  fileId: string,
): Promise<FileSystemFileHandle | null> {
  const stored = await transact<HandleRecord | undefined>([HANDLES], "readonly", (transaction) =>
    transaction.objectStore(HANDLES).get([code, fileId]),
  );
  return stored?.handle ?? null;
}

export async function loadChunkDigests(code: string, fileId: string): Promise<Map<number, Bytes>> {
  const records = await transact([DIGESTS], "readonly", (transaction) =>
    transaction.objectStore(DIGESTS).getAll(under(code, fileId)),
  );
  const digests = new Map<number, Bytes>();
  for (const record of (records ?? []) as DigestRecord[]) digests.set(record.index, record.digest);
  return digests;
}

export async function forgetUploadRecord(code: string, fileId: string): Promise<void> {
  await transact([UPLOADS, DIGESTS, HANDLES], "readwrite", (transaction) => {
    transaction.objectStore(UPLOADS).delete([code, fileId]);
    transaction.objectStore(DIGESTS).delete(under(code, fileId));
    transaction.objectStore(HANDLES).delete([code, fileId]);
    return null;
  });
}

export async function forgetUploadRecords(code: string): Promise<void> {
  await transact([UPLOADS, DIGESTS, HANDLES], "readwrite", (transaction) => {
    transaction.objectStore(UPLOADS).delete(under(code));
    transaction.objectStore(DIGESTS).delete(under(code));
    transaction.objectStore(HANDLES).delete(under(code));
    return null;
  });
}
