import { routes } from "@onesend/shared/contract";
import { describe, expect, it } from "vitest";

import { call, createSession, errorCode } from "../helpers";

/** A report that the API accepts (202) when it comes from the app itself. */
function report(code: string): { code: string; reason: string; details: string } {
  return { code, reason: "malware", details: "The archive holds a trojan." };
}

describe("requests from pages of other sites", () => {
  it("are refused when the browser marks them as cross-site", async () => {
    const session = await createSession();
    const own = await call("POST", routes.reports(), {
      json: report(session.code),
      headers: { "sec-fetch-site": "same-origin" },
    });
    expect(own.status).toBe(200);

    const foreign = await call("POST", routes.reports(), {
      json: report(session.code),
      headers: { "sec-fetch-site": "cross-site" },
    });
    expect(foreign.status).toBe(400);
    expect(await errorCode(foreign)).toBe("BAD_REQUEST");
  });

  it("are refused when they carry JSON under another content type", async () => {
    const session = await createSession();
    const body = new TextEncoder().encode(JSON.stringify(report(session.code)));
    for (const type of ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"]) {
      const response = await call("POST", routes.reports(), {
        body,
        headers: { "content-type": type },
      });
      expect(response.status, type).toBe(400);
    }
    const declared = await call("POST", routes.reports(), {
      body,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
    expect(declared.status).toBe(200);
  });

  it("are still answered when they only read", async () => {
    for (const site of ["same-origin", "same-site", "none", "cross-site"]) {
      const response = await call("GET", routes.config(), { headers: { "sec-fetch-site": site } });
      expect(response.status, site).toBe(200);
    }
  });
});
