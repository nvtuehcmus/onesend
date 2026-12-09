import type { DatabasePlugin } from "../../ports/database-plugin.port";

export const cloudflareDatabasePlugin: DatabasePlugin = (env) => env.DB;
