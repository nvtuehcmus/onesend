import type { JobsEnv } from "../../../config/env";
import type { Database } from "./database.port";

export type DatabasePlugin = (env: JobsEnv) => Database;
