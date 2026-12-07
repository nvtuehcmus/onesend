import type { ConfigResponse } from "@onesend/shared/contract";
import { routes } from "@onesend/shared/contract";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { call, dataOf } from "../helpers";

/** The public configuration, as Cloudflare's edge would pass a request from `country`. */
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
