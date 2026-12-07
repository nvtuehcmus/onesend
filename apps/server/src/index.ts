import { app } from "./app";

export { P2pObject } from "./service/p2p.object";
export { PresenceObject } from "./service/presence.object";
export { SessionObject } from "./service/session.object";

/**
 * The app Worker (wrangler.jsonc): the API, the web app's files, one session
 * object per session, the visit counter's object, and one object per network
 * with devices in P2P mode. The scheduled sweeps, and the deletions the
 * session objects and the sweeps send to the purge queue, run in the jobs
 * Worker (jobs.ts).
 */
export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
