import { refuseForeignSocket } from "./util/socket";

/** P2P mode: the devices of a network find each other through its P2pObject. */
export class P2pService {
  constructor(private readonly env: Env) {}

  /** Hands a device's stream to the object of its network, named by the network's keyed hash. */
  async live(request: Request, ipHash: string): Promise<Response> {
    return refuseForeignSocket(request) ?? this.env.P2P.getByName(ipHash).fetch(request);
  }
}
