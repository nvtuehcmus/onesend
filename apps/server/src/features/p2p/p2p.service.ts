import { refuseForeignSocket } from "../../shared/util/socket";

export class P2pService {
  constructor(private readonly env: Env) {}

  async live(request: Request, ipHash: string): Promise<Response> {
    return refuseForeignSocket(request) ?? this.env.P2P.getByName(ipHash).fetch(request);
  }
}
