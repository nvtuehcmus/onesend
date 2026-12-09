import type { BlobStore } from "../../ports/storage.port";

export function r2BlobStore(bucket: R2Bucket): BlobStore {
  return {
    limits: { deleteBatch: 1000, listPage: 1000 },

    async putStream(key, body) {
      const object = await bucket.put(key, body);
      if (!object) throw new Error("the blob store did not store the object");
      return object.size;
    },

    async putBytes(key, bytes) {
      await bucket.put(key, bytes);
    },

    async get(key) {
      const object = await bucket.get(key);
      if (!object) return null;
      return { body: object.body, size: object.size };
    },

    async getBytes(key) {
      const object = await bucket.get(key);
      if (!object) return null;
      return new Uint8Array(await object.arrayBuffer());
    },

    async delete(keys) {
      if (keys.length > 0) await bucket.delete([...keys]);
    },

    async list({ prefix, cursor, limit, delimiter }) {
      const options: R2ListOptions = { prefix, limit, delimiter };
      if (cursor) options.cursor = cursor;
      const page = await bucket.list(options);
      let next: string | null = null;
      if (page.truncated) next = page.cursor;
      return {
        blobs: page.objects.map((object) => ({
          key: object.key,
          size: object.size,
          uploadedAt: object.uploaded.getTime(),
        })),
        prefixes: page.delimitedPrefixes,
        cursor: next,
      };
    },
  };
}
