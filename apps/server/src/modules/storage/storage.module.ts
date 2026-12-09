import { plugins } from "../../bootstrap/plugins";
import type { JobsEnv } from "../../config/env";
import type { BlobStore } from "./ports/storage.port";

export function createBlobStore(env: JobsEnv): BlobStore {
  return plugins.storage(env);
}
