import type { BlobStore } from "../ports/storage.port";

export async function deletePrefix(
  store: BlobStore,
  prefix: string,
  maxPages: number,
): Promise<{ deleted: number; done: boolean }> {
  const pageSize = Math.min(store.limits.listPage, store.limits.deleteBatch);
  let deleted = 0;
  for (let page = 0; page < maxPages; page++) {
    const { blobs } = await store.list({ prefix, limit: pageSize });
    if (blobs.length === 0) return { deleted, done: true };
    await store.delete(blobs.map((blob) => blob.key));
    deleted += blobs.length;
  }
  return { deleted, done: false };
}
