import type { Bytes } from "@onesend/shared/protocol";

/**
 * What this browser keeps about the files it is uploading, so that an upload
 * cut short by a reload, a closed tab or a crash can go on: the file's
 * details, and the SHA-256 of each chunk's plaintext, written before the
 * chunk is sent. When the file is picked again, the chunks the server holds
 * are hashed and compared, so a different file is never mixed in.
 *
 * A file's handle (Chrome and Edge, see `lib/file-handles.ts`) is kept in a
 * store of its own and read back only when the person asks to go on: reading
 * one back crashes the whole browser in some Chromium builds, and the records
 * are read every time a session page opens.
 *
 * A database of its own, apart from "onesend": the release before this one
 * opens "onesend" at version 2, and it must still open it after a rollback.
 * Everything here is removed when the file is complete or deleted, or its
 * session ends.
 */

const DATABASE = "onesend-uploads";
const UPLOADS = "uploads";
const DIGESTS = "digests";
const HANDLES = "handles";

export interface UploadRecord {
  code: string;
  fileId: string;
  name: string;
  size: number;
  /** The file's last modified time, as the browser gave it. */
  modified: number;
  type: string;
  chunkSize: number;
  chunks: number;
  /**
   * A handle to the file is kept too, so that after a reload the page can ask
   * to read the file again instead of asking for it.
   */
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

/** Every key of a session, or of one of its files: array keys sort after any string or number. */
function under(...prefix: string[]): IDBKeyRange {
  return IDBKeyRange.bound(prefix, [...prefix, []]);
}

let connection: Promise<IDBDatabase> | null = null;

/** One connection, kept open: a digest is written for every chunk sent. */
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
      // A later release that needs another version, or the browser clearing
      // the site's data: let go, and open again next time.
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

/** Runs `work` in one transaction and settles when the transaction does. */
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

/**
 * Keeps the record of an upload, with the file's handle when there is one,
 * and returns the record as kept. A browser that cannot store the handle
 * keeps the rest: the file is then picked again after a reload.
 */
export async function saveUploadRecord(
  record: UploadRecord,
  handle: FileSystemFileHandle | null,
): Promise<UploadRecord> {
  if (handle) {
    const kept: UploadRecord = { ...record, handleKept: true };
    const stored: HandleRecord = { code: record.code, fileId: record.fileId, handle };
    try {
      // The handle first: if it cannot be stored, nothing is.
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

/** Keeps the SHA-256 of one chunk's plaintext. */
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

/** The uploads this browser was making in a session. */
export async function loadUploadRecords(code: string): Promise<UploadRecord[]> {
  const records = await transact([UPLOADS], "readonly", (transaction) =>
    transaction.objectStore(UPLOADS).getAll(under(code)),
  );
  return (records ?? []) as UploadRecord[];
}

/** One upload's record, or null once it is gone. */
export async function loadUploadRecord(code: string, fileId: string): Promise<UploadRecord | null> {
  const record = await transact<UploadRecord | undefined>([UPLOADS], "readonly", (transaction) =>
    transaction.objectStore(UPLOADS).get([code, fileId]),
  );
  return record ?? null;
}

/**
 * The handle kept with an upload, or null. Read only when the person asks to
 * go on, in a browser that keeps handles (`keepsFileHandles`).
 */
export async function loadFileHandle(
  code: string,
  fileId: string,
): Promise<FileSystemFileHandle | null> {
  const stored = await transact<HandleRecord | undefined>([HANDLES], "readonly", (transaction) =>
    transaction.objectStore(HANDLES).get([code, fileId]),
  );
  return stored?.handle ?? null;
}

/** The chunk hashes kept for an upload, by chunk index. */
export async function loadChunkDigests(code: string, fileId: string): Promise<Map<number, Bytes>> {
  const records = await transact([DIGESTS], "readonly", (transaction) =>
    transaction.objectStore(DIGESTS).getAll(under(code, fileId)),
  );
  const digests = new Map<number, Bytes>();
  for (const record of (records ?? []) as DigestRecord[]) digests.set(record.index, record.digest);
  return digests;
}

/** Removes an upload's record, its chunk hashes and its handle. */
export async function forgetUploadRecord(code: string, fileId: string): Promise<void> {
  await transact([UPLOADS, DIGESTS, HANDLES], "readwrite", (transaction) => {
    transaction.objectStore(UPLOADS).delete([code, fileId]);
    transaction.objectStore(DIGESTS).delete(under(code, fileId));
    transaction.objectStore(HANDLES).delete([code, fileId]);
    return null;
  });
}

/** Removes everything kept about a session's uploads. */
export async function forgetUploadRecords(code: string): Promise<void> {
  await transact([UPLOADS, DIGESTS, HANDLES], "readwrite", (transaction) => {
    transaction.objectStore(UPLOADS).delete(under(code));
    transaction.objectStore(DIGESTS).delete(under(code));
    transaction.objectStore(HANDLES).delete(under(code));
    return null;
  });
}
