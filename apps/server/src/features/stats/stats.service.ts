import { refuseForeignSocket } from "../../shared/util/socket";
import { NETWORK_HEADER, PRESENCE_NAME } from "./presence.object";

export class StatsService {
  constructor(private readonly env: Env) {}

  async live(request: Request, ipHash: string): Promise<Response> {
    const refused = refuseForeignSocket(request);
    if (refused) return refused;
    const forwarded = new Request(request);
    forwarded.headers.set(NETWORK_HEADER, ipHash);
    return this.env.PRESENCE.getByName(PRESENCE_NAME).fetch(forwarded);
  }
}
