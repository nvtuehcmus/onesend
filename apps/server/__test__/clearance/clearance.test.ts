import type { ConfigResponse } from "@onesend/shared/contract";
import { ApiErrorCode, routes } from "@onesend/shared/contract";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { app } from "../../src/app";
import { CLEARANCE_COOKIE } from "../../src/middleware/clearance";
import { networkOf } from "../../src/shared/util/network";
import { hashIp, signClearance } from "../../src/shared/token";
import { dataOf, errorCode } from "../helpers";

/**
 * The deployed instance runs with the bot check on, while the shared test
 * setup runs without it. These tests call the app with the setting turned on.
 * Turnstile itself is stood in for where a test needs its answer.
 */
const PAGE = "https://check.onesend.test/";
const withCheck: Env = Object.assign(Object.create(env) as Env, {
  BOT_CHECK: "turnstile",
  // Cloudflare's published test keys.
  TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
  TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
  BOT_CHECK_PAGE: PAGE,
});

const context = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

const ADDRESS = "203.0.113.20";

function send(
  method: string,
  path: string,
  options: { cookie?: string; body?: string; address?: string } = {},
): Promise<Response> {
  const headers = new Headers({
    "content-type": "application/json",
    "cf-connecting-ip": options.address ?? ADDRESS,
  });
  if (options.cookie) headers.set("cookie", `${CLEARANCE_COOKIE}=${options.cookie}`);
  let body: string | undefined;
  if (method !== "GET") body = options.body ?? "{}";
  return Promise.resolve(
    app.fetch(
      new Request(`https://onesend.test${path}`, { method, headers, body }),
      withCheck,
      context,
    ),
  );
}

async function errorOf(response: Response): Promise<string> {
  return errorCode(response);
}

/** A clearance as the API issues it to a caller at `address`. */
async function clearance(expiresAt: number, address = ADDRESS, key = env.SIGNING_KEY) {
  return signClearance(key, expiresAt, await hashIp(env.IP_HASH_KEY, networkOf(address)));
}

/** Every route that needs a passed bot check. */
const GUARDED = [routes.sessions(), routes.join("12345678"), routes.reports(), routes.orders()];

describe("bot-check gate, turned on", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("tells the page which check to run, and where", async () => {
    const response = await send("GET", routes.config());
    const config = await dataOf<ConfigResponse>(response);
    expect(config.botCheck).toEqual({
      provider: "turnstile",
      siteKey: "1x00000000000000000000AA",
      page: PAGE,
    });
  });

  it.each(GUARDED)("refuses %s without a clearance cookie", async (path) => {
    const response = await send("POST", path);
    expect(response.status).toBe(403);
    expect(await errorOf(response)).toBe(ApiErrorCode.clearanceRequired);
  });

  it.each(GUARDED)("lets %s through with a valid cookie", async (path) => {
    const response = await send("POST", path, { cookie: await clearance(Date.now() + 60_000) });
    // Past the gate, the route answers for itself. The empty object does not
    // match its contract, except for `join`, where it asks to enter an open
    // session: the code has none.
    if (path === routes.join("12345678")) {
      expect(response.status).toBe(401);
      expect(await errorOf(response)).toBe(ApiErrorCode.accessDenied);
    } else {
      expect(response.status).toBe(422);
      expect(await errorOf(response)).toBe(ApiErrorCode.validationFailed);
    }
  });

  it("refuses a cookie earned on another network", async () => {
    const cookie = await clearance(Date.now() + 60_000, "198.51.100.7");
    const response = await send("POST", routes.sessions(), { cookie });
    expect(await errorOf(response)).toBe(ApiErrorCode.clearanceRequired);
  });

  it("refuses an expired cookie, a forged one, and one whose time was changed", async () => {
    for (const cookie of [
      await clearance(Date.now() - 1),
      await clearance(Date.now() + 60_000, ADDRESS, "another-key"),
      (await clearance(Date.now() + 60_000)).replace(/\.\d+\./, `.${Date.now() + 86_400_000}.`),
    ]) {
      const response = await send("POST", routes.sessions(), { cookie });
      expect(await errorOf(response)).toBe(ApiErrorCode.clearanceRequired);
    }
  });

  it("gives a clearance only for a token made on the check page", async () => {
    const answers = [{ success: true, hostname: "check.onesend.test" }];
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(Response.json(answers.shift() ?? { success: true, hostname: "evil.test" })),
    );
    const body = JSON.stringify({ token: "a-turnstile-token" });

    const passed = await send("POST", routes.clearance(), { body });
    expect(passed.status).toBe(200);
    const cookie = /onesend_clearance=([^;]+)/.exec(passed.headers.get("set-cookie") ?? "")?.[1];
    expect(cookie).toBeTruthy();
    // Past the gate: the route itself refuses the empty object.
    const after = await send("POST", routes.sessions(), { cookie: cookie! });
    expect(await errorOf(after)).toBe(ApiErrorCode.validationFailed);

    // The same widget used on another site produces tokens that name that site.
    const elsewhere = await send("POST", routes.clearance(), { body });
    expect(await errorOf(elsewhere)).toBe(ApiErrorCode.clearanceRequired);
  });

  it("fails closed when the secret key or the check page is missing", async () => {
    for (const missing of [{ TURNSTILE_SECRET_KEY: "" }, { BOT_CHECK_PAGE: "" }]) {
      const broken: Env = Object.assign(Object.create(withCheck) as Env, missing);
      const response = await app.fetch(
        new Request(`https://onesend.test${routes.sessions()}`, { method: "POST", body: "{}" }),
        broken,
        context,
      );
      expect(response.status).toBe(500);
    }
  });
});
