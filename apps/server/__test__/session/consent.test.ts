import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import type { ConfigResponse } from "../../src/shared/contract";
import { routes } from "../../src/shared/contract";
import { call, dataOf } from "../helpers";

async function configFrom(country: string): Promise<ConfigResponse> {
  const request = new Request(`https://onesend.test${routes.config()}`, {
    cf: { country } as IncomingRequestCfProperties,
  });
  return dataOf<ConfigResponse>(await exports.default.fetch(request));
}

describe("the public configuration's consent answer", () => {
  it("asks first for a visitor from the EEA, the UK or Switzerland, and not from elsewhere", async () => {
    expect((await configFrom("DE")).consentRequired).toBe(true);
    expect((await configFrom("GB")).consentRequired).toBe(true);
    expect((await configFrom("VN")).consentRequired).toBe(false);
    expect((await configFrom("US")).consentRequired).toBe(false);
  });

  it("asks first when the request says nothing of its country", async () => {
    const config = await dataOf<ConfigResponse>(await call("GET", routes.config()));
    expect(config.consentRequired).toBe(true);
  });
});
