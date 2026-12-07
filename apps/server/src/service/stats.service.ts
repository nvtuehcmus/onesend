import { NETWORK_HEADER, PRESENCE_NAME } from "./presence.policy";
import { refuseForeignSocket } from "./util/socket";

/** The visit counter under every page. Its numbers live in PresenceObject. */
export class StatsService {
  constructor(private readonly env: Env) {}

  /**
   * Hands a page's counter stream to the counter's object, with the keyed
   * hash of the caller's network for its per-network limit. Only onesend's own
   * pages are counted, so another site cannot make its visitors' browsers
   * inflate the numbers.
   */
  async live(request: Request, ipHash: string): Promise<Response> {
    const refused = refuseForeignSocket(request);
    if (refused) return refused;
    const forwarded = new Request(request);
    forwarded.headers.set(NETWORK_HEADER, ipHash);
    return this.env.PRESENCE.getByName(PRESENCE_NAME).fetch(forwarded);
  }
}
