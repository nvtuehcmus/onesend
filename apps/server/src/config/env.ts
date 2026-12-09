export type JobsEnv = Pick<Env, "DB" | "BLOBS" | "SESSIONS" | "PURGE">;

export interface AppEnv {
  Bindings: Env;
  Variables: {
    requestId: string;
    ticket: string;
    ipHash: string;
  };
}
