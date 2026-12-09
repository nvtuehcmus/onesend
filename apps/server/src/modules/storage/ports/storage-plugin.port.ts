import type { JobsEnv } from "../../../config/env";
import type { BlobStore } from "./storage.port";

export type StoragePlugin = (env: JobsEnv) => BlobStore;
