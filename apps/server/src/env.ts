/**
 * The bindings of the jobs Worker (wrangler.jobs.jsonc), which runs the
 * scheduled sweeps and the purge queue's consumer: a part of the API Worker's,
 * under the same names. Code that runs there takes this type, so the compiler
 * refuses any binding the jobs Worker does not have.
 */
export type JobsEnv = Pick<Env, "DB" | "BLOBS" | "SESSIONS" | "PURGE">;

/** Types shared by every Hono route and gate of the API. */
export interface AppEnv {
  Bindings: Env;
  Variables: {
    /** Set first, for every request: names it in the answer's `meta` and in the log. */
    requestId: string;
    /** Set by the ticket gate: the caller's device ticket, already checked for this session code. */
    ticket: string;
    /** Set by the client gate: keyed hash of the caller's address. */
    ipHash: string;
  };
}
