import { plugins } from "../../bootstrap/plugins";
import type { JobsEnv } from "../../config/env";
import type { Database } from "./ports/database.port";

export function database(env: JobsEnv): Database {
  return plugins.database(env);
}
