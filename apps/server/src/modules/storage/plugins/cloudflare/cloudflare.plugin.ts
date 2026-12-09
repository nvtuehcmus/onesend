import type { StoragePlugin } from "../../ports/storage-plugin.port";
import { r2BlobStore } from "./r2.adapter";

export const cloudflareStoragePlugin: StoragePlugin = (env) => r2BlobStore(env.BLOBS);
