import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { app } from "../../src/bootstrap/app";
import { GRANT_HEADER, routes } from "../../src/shared/contract";
import { networkOf } from "../../src/shared/util/network";
import { hashIp } from "../../src/shared/token";
import { createSession, declareFile, errorCode, view } from "../helpers";

const asked: string[] = [];
const overLimit = Object.create(env, {
  RATE_LIMIT: { value: "cloudflare" },
  RL_WRITE: {
    value: {
      limit: ({ key }: { key: string }) => {
        asked.push(key);
        return Promise.resolve({ success: false });
      },
    },
  },
}) as Env;

const context = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

const ADDRESS = "203.0.113.50";

describe("a network that stores too much in a minute", () => {
  it("is refused whatever would be stored, and goes on reading", async () => {
    const session = await createSession();
    const { code, owner } = session;
    const file = await declareFile(code, owner, 1000);
    const send = (method: string, path: string, headers: Record<string, string>) =>
      app.fetch(
        new Request(`https://onesend.test${path}`, {
          method,
          headers: { "cf-connecting-ip": ADDRESS, ...headers },
        }),
        overLimit,
        context,
      );

    const ticket = { authorization: `Bearer ${owner}` };
    const grant = { [GRANT_HEADER]: file.grant };
    for (const [method, path, proof] of [
      ["POST", routes.files(code), ticket],
      ["PUT", routes.chunk(code, file.fileId, 0), grant],
      ["PUT", routes.thumb(code, file.fileId), grant],
      ["POST", routes.note(code), ticket],
      ["POST", routes.noteSnapshot(code), ticket],
    ] as const) {
      const refused = await send(method, path, proof);
      expect(refused.status, path).toBe(429);
      expect(await errorCode(refused), path).toBe("RATE_LIMITED");
    }
    const network = await hashIp(env.IP_HASH_KEY, networkOf(ADDRESS));
    expect(asked).toEqual(Array.from({ length: 5 }, () => network));

    expect((await send("GET", routes.session(code), ticket)).status).toBe(200);
    expect((await view(code, owner)).files).toHaveLength(1);
  });
});
