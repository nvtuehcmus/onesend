import { routes } from "@onesend/shared/contract";
import { randomBytes, toBase64Url } from "@onesend/shared/protocol";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { call, createSession, sessionUid } from "../helpers";

async function reportsFor(code: string) {
  const { results } = await env.DB.prepare(
    `SELECT session_uid, reason, details, contact, verified, reporter_ip_hash, status
       FROM abuse_reports WHERE code = ? ORDER BY created_at`,
  )
    .bind(code)
    .all<{
      session_uid: string | null;
      reason: string;
      details: string;
      contact: string;
      verified: number;
      reporter_ip_hash: string;
      status: string;
    }>();
  return results;
}

describe("abuse reports", () => {
  it("are stored against the session, with a hashed address and never a raw one", async () => {
    const session = await createSession();
    const response = await call("POST", routes.reports(), {
      headers: { "cf-connecting-ip": "203.0.113.50" },
      json: { code: session.code, reason: "malware", details: "The archive holds a trojan." },
    });
    expect(response.status).toBe(200);

    const [report] = await reportsFor(session.code);
    expect(report).toMatchObject({
      session_uid: await sessionUid(session.code),
      reason: "malware",
      details: "The archive holds a trojan.",
      contact: "",
      verified: 0,
      status: "open",
    });
    expect(report!.reporter_ip_hash).toMatch(/^[0-9a-f]{32}$/);
    expect(report!.reporter_ip_hash).not.toContain("203");
  });

  it("are marked verified only when the reporter proves access", async () => {
    const session = await createSession();
    await call("POST", routes.reports(), {
      json: { code: session.code, reason: "illegal", accessToken: session.accessToken },
    });
    await call("POST", routes.reports(), {
      json: { code: session.code, reason: "illegal", accessToken: toBase64Url(randomBytes(32)) },
    });
    expect((await reportsFor(session.code)).map((report) => report.verified)).toEqual([1, 0]);
  });

  it("answer the same for a code without a session, and count no wrong attempt", async () => {
    const session = await createSession();
    const unknown = await call("POST", routes.reports(), {
      json: { code: "98765432", reason: "other" },
    });
    expect(unknown.status).toBe(200);
    expect((await reportsFor("98765432"))[0]).toMatchObject({ session_uid: null, verified: 0 });

    // A wrong token in a report is not a wrong attempt at entering the session.
    for (let i = 0; i < 6; i++) {
      await call("POST", routes.reports(), {
        headers: { "cf-connecting-ip": `203.0.113.${60 + i}` },
        json: { code: session.code, reason: "other", accessToken: toBase64Url(randomBytes(32)) },
      });
    }
    const entry = await call("POST", routes.join(session.code), {
      json: { accessToken: session.accessToken },
    });
    expect(entry.status).toBe(200);
  });

  it("reject a report that names no reason or a malformed code", async () => {
    // JSON that does not match the contract: 422 VALIDATION_FAILED, as in StepX.
    expect((await call("POST", routes.reports(), { json: { code: "12345678" } })).status).toBe(422);
    expect(
      (await call("POST", routes.reports(), { json: { code: "1234", reason: "other" } })).status,
    ).toBe(422);
  });
});
