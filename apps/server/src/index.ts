import { app } from "./bootstrap/app";

export { P2pObject } from "./features/p2p/p2p.object";
export { PresenceObject } from "./features/stats/presence.object";
export { SessionObject } from "./features/session/session.object";

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
