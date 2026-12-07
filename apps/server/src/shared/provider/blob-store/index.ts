import type { BlobStore } from "./contract";

import type { BlobStoreEnv } from "../wiring";
import { wireBlobStore } from "../wiring";

export type { BlobBody, BlobInfo, BlobPage, BlobStore } from "./contract";

export function createBlobStore(env: BlobStoreEnv): BlobStore {
  return wireBlobStore(env);
}

const ROOT = "v1";
const ID = /^[0-9a-f]{32}$/;

function id(value: string): string {
  if (!ID.test(value)) throw new Error("blob key part is not a 32-character hexadecimal id");
  return value;
}

/**
 * Where everything of a session lives: under one prefix named after the
 * session's random id, so deleting the prefix deletes the session.
 *
 *   v1/<session id>/_slot                 key slot: verifier and wrapped session key (an open
 *                                         slot's secret is kept in the session record instead)
 *   v1/<session id>/_slot/<slot id>       the key slot that took its place, once the owner set,
 *                                         changed or removed the session's password
 *   v1/<session id>/_note/<entry id>      one sealed entry of the shared note
 *   v1/<session id>/<file id>/_meta       sealed file metadata
 *   v1/<session id>/<file id>/_thumb      sealed thumbnail, of a file that has one
 *   v1/<session id>/<file id>/<index>     sealed chunk
 */
export const blobKeys = {
  root: () => `${ROOT}/`,
  session: (uid: string) => `${ROOT}/${id(uid)}/`,
  /** Without a slot id: the first slot's key, and the prefix every slot of the session shares. */
  slot: (uid: string, slotId?: string) => {
    const first = `${ROOT}/${id(uid)}/_slot`;
    if (slotId === undefined) return first;
    return `${first}/${id(slotId)}`;
  },
  noteEntry: (uid: string, entryId: string) => `${ROOT}/${id(uid)}/_note/${id(entryId)}`,
  file: (uid: string, fileId: string) => `${ROOT}/${id(uid)}/${id(fileId)}/`,
  meta: (uid: string, fileId: string) => `${ROOT}/${id(uid)}/${id(fileId)}/_meta`,
  thumb: (uid: string, fileId: string) => `${ROOT}/${id(uid)}/${id(fileId)}/_thumb`,
  chunk: (uid: string, fileId: string, index: number) => {
    if (!Number.isInteger(index) || index < 0) throw new Error("chunk index is not valid");
    return `${ROOT}/${id(uid)}/${id(fileId)}/${index}`;
  },

  /** The session id of a prefix such as `v1/<session id>/`. Null for anything else. */
  uidOfSessionPrefix(prefix: string): string | null {
    const match = /^v1\/([0-9a-f]{32})\/$/.exec(prefix);
    if (!match) return null;
    return match[1]!;
  },
} as const;

/**
 * Deletes what is stored under a prefix, at most `maxPages` list-and-delete
 * rounds per call so one invocation stays within its request budget.
 * `done` is true once a listing came back empty.
 */
export async function deletePrefix(
  store: BlobStore,
  prefix: string,
  maxPages: number,
): Promise<{ deleted: number; done: boolean }> {
  const pageSize = Math.min(store.limits.listPage, store.limits.deleteBatch);
  let deleted = 0;
  for (let page = 0; page < maxPages; page++) {
    // Always list from the start: what the previous round deleted is gone.
    const { blobs } = await store.list({ prefix, limit: pageSize });
    if (blobs.length === 0) return { deleted, done: true };
    await store.delete(blobs.map((blob) => blob.key));
    deleted += blobs.length;
  }
  return { deleted, done: false };
}

/** True when nothing is stored under the prefix. */
export async function isPrefixEmpty(store: BlobStore, prefix: string): Promise<boolean> {
  const { blobs } = await store.list({ prefix, limit: 1 });
  return blobs.length === 0;
}
