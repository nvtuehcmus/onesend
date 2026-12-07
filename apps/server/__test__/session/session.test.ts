import { blobKeys } from "../../src/shared/provider/blob-store";
import { hashIp } from "../../src/shared/token";
import { networkOf } from "../../src/shared/util/network";
import type { AccessInfoResponse, ConfigResponse, JoinResponse } from "@onesend/shared/contract";
import { routes, slotToWire } from "@onesend/shared/contract";
import {
  createOpenSlot,
  deriveOpenKek,
  equalBytes,
  fromBase64Url,
  fromUtf8,
  generateSessionKeyBytes,
  randomBytes,
  toBase64Url,
  unwrapSessionKey,
} from "@onesend/shared/protocol";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import {
  call,
  createSession,
  dataOf,
  errorCode,
  join,
  setPlan,
  setSetting,
  view,
} from "../helpers";

const wrongToken = () => toBase64Url(randomBytes(32));

/** A code other than `code`, for a session that does not exist. */
function codeOtherThan(code: string): string {
  if (code === "99999999") return "99999998";
  return "99999999";
}

describe("public configuration", () => {
  it("serves the limits of the default plan from the database", async () => {
    const response = await call("GET", routes.config());
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const config = await dataOf<ConfigResponse>(response);
    expect(config.botCheck).toEqual({ provider: "none", siteKey: null, page: null });
    expect(config.ttlSeconds).toBe(3 * 3_600);
    // A plan is its space and its lifetime: no count of devices, files or downloads.
    expect(config.limits).toEqual({ maxSessionBytes: 2 * 1024 ** 3 });
  });
});

describe("creating a session", () => {
  it("returns an eight-digit code, an owner ticket and the plan's limits", async () => {
    const session = await createSession();
    expect(session.code).toMatch(/^[1-9][0-9]{7}$/);
    expect(session.created.expiresAt).toBeGreaterThan(Date.now());

    const state = await view(session.code, session.owner);
    expect(state).toMatchObject({
      code: session.code,
      state: "active",
      role: "owner",
      kind: "link",
      usage: { bytes: 0, files: 0, devices: 1, downloads: 0 },
      attempts: { failed: 0, blocked: false },
      files: [],
    });
  });

  it("keeps the burn-after count the owner chose, since downloads have no other limit", async () => {
    const large = await createSession({ burnAfterDownloads: 1000 });
    expect((await view(large.code, large.owner)).burnAfterDownloads).toBe(1000);
    const small = await createSession({ burnAfterDownloads: 3 });
    expect((await view(small.code, small.owner)).burnAfterDownloads).toBe(3);
  });

  it("rejects a slot whose key-derivation parameters a client would refuse", async () => {
    const response = await call("POST", routes.sessions(), {
      json: {
        slot: {
          kind: "password",
          kdf: {
            algorithm: "argon2id",
            memoryKiB: 8,
            passes: 1,
            parallelism: 1,
            salt: toBase64Url(randomBytes(16)),
          },
          verifier: toBase64Url(randomBytes(32)),
          wrappedKey: toBase64Url(randomBytes(61)),
        },
        burnAfterDownloads: null,
      },
    });
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe("BAD_REQUEST");
  });

  it("rejects malformed and oversized bodies", async () => {
    const malformed = await call("POST", routes.sessions(), { json: { slot: {} } });
    expect(malformed.status).toBe(422);
    expect(await errorCode(malformed)).toBe("VALIDATION_FAILED");
    const notJson = await call("POST", routes.sessions(), {
      body: new TextEncoder().encode("{not json"),
      headers: { "content-type": "application/json" },
    });
    expect(notJson.status).toBe(400);
    expect(await errorCode(notJson)).toBe("INVALID_BODY");
    const huge = await call("POST", routes.sessions(), { json: { junk: "x".repeat(40_000) } });
    expect(huge.status).toBe(413);
  });

  it("stops one client from creating sessions without end", async () => {
    await setSetting("max_sessions_per_ip_per_day", 2);
    try {
      const ip = "203.0.113.9";
      await createSession({ ip });
      await createSession({ ip });
      const third = await call("POST", routes.sessions(), {
        headers: { "cf-connecting-ip": ip },
        json: {
          slot: {
            kind: "link",
            verifier: toBase64Url(randomBytes(32)),
            wrappedKey: toBase64Url(randomBytes(61)),
          },
          burnAfterDownloads: null,
        },
      });
      expect(third.status).toBe(429);
      // Sessions that ended, and left nothing in the directory, still count.
      await env.DB.prepare("DELETE FROM sessions").run();
      const fourth = await call("POST", routes.sessions(), {
        headers: { "cf-connecting-ip": ip },
        json: {
          slot: {
            kind: "link",
            verifier: toBase64Url(randomBytes(32)),
            wrappedKey: toBase64Url(randomBytes(61)),
          },
          burnAfterDownloads: null,
        },
      });
      expect(fourth.status).toBe(429);
      // Its own code: waiting a minute, as RATE_LIMITED would tell, does not help.
      expect(await errorCode(third)).toBe("LIMIT_SESSIONS_DAILY");
      // Another address is not affected.
      await createSession({ ip: "203.0.113.10" });
    } finally {
      await setSetting("max_sessions_per_ip_per_day", 50);
    }
  });
});

describe("entering a session", () => {
  it("tells a visitor how to derive access, and lets the right token in", async () => {
    const session = await createSession({ password: "correct horse battery" });
    const info = await dataOf<AccessInfoResponse>(await call("GET", routes.access(session.code)));
    expect(info.kind).toBe("password");

    const response = await call("POST", routes.join(session.code), {
      json: { accessToken: session.accessToken },
    });
    expect(response.status).toBe(200);
    const joined = await dataOf<JoinResponse>(response);
    expect(joined.kind).toBe("password");
    expect(joined.wrappedKey).toHaveLength(82);

    const state = await view(session.code, joined.ticket);
    expect(state.role).toBe("member");
    expect(state.attempts).toBeNull();
    expect(state.usage.devices).toBe(2);
  });

  it("answers a code without a session like a real session of one of the three kinds", async () => {
    const realPassword = await dataOf<AccessInfoResponse>(
      await call("GET", routes.access((await createSession({ password: "a long one" })).code)),
    );
    const realOpen = await dataOf<AccessInfoResponse>(
      await call("GET", routes.access((await createSession({ open: true })).code)),
    );
    const realLink = await dataOf<AccessInfoResponse>(
      await call("GET", routes.access((await createSession()).code)),
    );
    expect(realLink.kind).toBe("link");

    const kinds = { open: 0, password: 0, link: 0 };
    for (let index = 0; index < 60; index++) {
      const code = String(90_000_000 + index * 7919);
      const first = await dataOf<AccessInfoResponse>(await call("GET", routes.access(code)));
      const again = await dataOf<AccessInfoResponse>(await call("GET", routes.access(code)));
      // Stable for a code, and shaped exactly like a real answer of its kind.
      expect(again).toEqual(first);
      kinds[first.kind]++;
      if (first.kind === "open") expect(first).toEqual(realOpen);
      if (first.kind === "link") expect(first).toEqual(realLink);
      if (first.kind === "password" && realPassword.kind === "password") {
        expect({ ...first.kdf, salt: "" }).toEqual({ ...realPassword.kdf, salt: "" });
      }
    }
    // Most sessions are open (quick, the default), and so are most made-up
    // answers; the two advanced ways each get a share, so neither answer
    // singles out a live session.
    expect(kinds.open).toBeGreaterThan(kinds.password + kinds.link);
    expect(kinds.password).toBeGreaterThan(0);
    expect(kinds.link).toBeGreaterThan(0);
  });

  it("answers the same way for a code without a session as for a wrong secret", async () => {
    const session = await createSession({ password: "correct horse battery" });
    const unknownCode = codeOtherThan(session.code);

    const real = await call("GET", routes.access(session.code));
    const decoy = await call("GET", routes.access(unknownCode));
    expect(decoy.status).toBe(real.status);

    const wrongSecret = await call("POST", routes.join(session.code), {
      json: { accessToken: wrongToken() },
    });
    const noSession = await call("POST", routes.join(unknownCode), {
      json: { accessToken: wrongToken() },
    });
    expect(noSession.status).toBe(wrongSecret.status);
    // The same refusal; only the envelope's `meta` (request id, time) differs.
    const errorPart = async (response: Response) =>
      (await response.json<{ error: unknown }>()).error;
    expect(await errorPart(noSession)).toEqual(await errorPart(wrongSecret));
  });

  it("pauses entry after wrong attempts, refusing even the right token meanwhile", async () => {
    await setSetting("lockout_steps", [{ failures: 3, seconds: 600 }]);
    const session = await createSession({ password: "correct horse battery" });
    for (let i = 0; i < 3; i++) {
      const response = await call("POST", routes.join(session.code), {
        json: { accessToken: wrongToken() },
      });
      expect(response.status).toBe(401);
      expect(await errorCode(response)).toBe("ACCESS_DENIED");
    }

    const right = await call("POST", routes.join(session.code), {
      json: { accessToken: session.accessToken },
    });
    expect(right.status).toBe(401);
    expect(await errorCode(right)).toBe("ACCESS_DENIED");

    // The owner sees what happened and can reopen entry.
    const state = await view(session.code, session.owner);
    expect(state.attempts).toEqual({ failed: 3, blocked: true });
    expect(
      (await call("POST", routes.unlock(session.code), { ticket: session.owner })).status,
    ).toBe(200);
    expect((await view(session.code, session.owner)).attempts).toEqual({
      failed: 0,
      blocked: false,
    });
    await join(session);
    await setSetting("lockout_steps", [
      { failures: 5, seconds: 60 },
      { failures: 10, seconds: 900 },
    ]);
  });

  it("closes entry for good after too many wrong attempts in total", async () => {
    await setSetting("lockout_steps", []);
    await setSetting("lockout_hard_failures", 4);
    const session = await createSession();
    for (let i = 0; i < 4; i++) {
      await call("POST", routes.join(session.code), { json: { accessToken: wrongToken() } });
    }
    const right = await call("POST", routes.join(session.code), {
      json: { accessToken: session.accessToken },
    });
    expect(right.status).toBe(401);
    expect((await view(session.code, session.owner)).attempts).toEqual({
      failed: 4,
      blocked: true,
    });
    await setSetting("lockout_hard_failures", 20);
    await setSetting("lockout_steps", [
      { failures: 5, seconds: 60 },
      { failures: 10, seconds: 900 },
    ]);
  });

  it("lets any number of devices in", async () => {
    // The older limit column is no longer read: setting it changes nothing.
    await setPlan("max_devices", 2);
    try {
      const session = await createSession();
      for (let index = 0; index < 8; index++) await join(session);
      const usage = (await view(session.code, session.owner)).usage;
      expect(usage.devices).toBe(9);
    } finally {
      await setPlan("max_devices", 5);
    }
  });
});

describe("a session without a password", () => {
  it("lets in whoever names its code, with the secret that unwraps the key", async () => {
    const session = await createSession({ open: true });
    const info = await dataOf<AccessInfoResponse>(await call("GET", routes.access(session.code)));
    expect(info).toEqual({ kind: "open" });

    const response = await call("POST", routes.join(session.code), { json: {} });
    expect(response.status).toBe(200);
    const joined = await dataOf<JoinResponse>(response);
    expect(joined.kind).toBe("open");
    const raw = await unwrapSessionKey(
      await deriveOpenKek(fromBase64Url(joined.secret!)),
      fromBase64Url(joined.wrappedKey),
      "open",
    );
    expect(equalBytes(raw, session.sessionKeyBytes)).toBe(true);

    const state = await view(session.code, joined.ticket);
    expect(state.kind).toBe("open");
    expect(state.role).toBe("member");
    expect(state.usage.devices).toBe(2);
  });

  it("keeps the secret apart from the wrapped key, out of the blob store", async () => {
    const session = await createSession({ open: true });
    const row = await env.DB.prepare("SELECT uid FROM sessions WHERE code = ?")
      .bind(session.code)
      .first<{ uid: string }>();
    const stored = await env.BLOBS.get(blobKeys.slot(row!.uid));
    const slot = JSON.parse(fromUtf8(new Uint8Array(await stored!.arrayBuffer()))) as object;
    expect(Object.keys(slot).sort()).toEqual(["kind", "wrappedKey"]);
  });

  it("is refused to a slot whose secret does not open its key", async () => {
    const wire = slotToWire(await createOpenSlot(generateSessionKeyBytes()));
    const other = slotToWire(await createOpenSlot(generateSessionKeyBytes()));
    if (wire.kind !== "open" || other.kind !== "open") throw new Error("expected open slots");
    const response = await call("POST", routes.sessions(), {
      headers: { "cf-connecting-ip": "198.51.100.251" },
      json: { slot: { ...wire, secret: other.secret }, burnAfterDownloads: null },
    });
    expect(response.status).toBe(400);
  });

  it("is still shut to devices while the owner keeps it locked", async () => {
    const session = await createSession({ open: true });
    await call("POST", routes.lock(session.code), { ticket: session.owner });
    const response = await call("POST", routes.join(session.code), { json: {} });
    expect(response.status).toBe(423);
    expect(await errorCode(response)).toBe("SESSION_LOCKED");
  });

  it("does not let a password or link session in without its secret", async () => {
    for (const session of [
      await createSession({ password: "a long one" }),
      await createSession(),
    ]) {
      const response = await call("POST", routes.join(session.code), { json: {} });
      expect(response.status).toBe(401);
      expect(await errorCode(response)).toBe("ACCESS_DENIED");
    }
  });
});

describe("guessing codes", () => {
  /** Runs `test` with a smaller hourly allowance of failed entries, then puts it back. */
  async function withMissAllowance(allowance: number, test: () => Promise<void>): Promise<void> {
    await setSetting("max_entry_misses_per_ip_per_hour", allowance);
    try {
      await test();
    } finally {
      await setSetting("max_entry_misses_per_ip_per_hour", 30);
    }
  }

  /** Runs `test` with a shorter burst of failed entries that blocks a network, then puts it back. */
  async function withBurst(misses: number, test: () => Promise<void>): Promise<void> {
    await setSetting("entry_burst_misses", misses);
    try {
      await test();
    } finally {
      await setSetting("entry_burst_misses", 10);
    }
  }

  /** The error of a refusal, with how long it says to wait. */
  async function refusalOf(response: Response): Promise<{ code: string; retryAfter?: number }> {
    const body = await response.json<{ error: { code: string; retryAfter?: number } }>();
    return body.error;
  }

  it("is refused to a network after too many failed entries in an hour", async () => {
    await withMissAllowance(3, async () => {
      const guesser = { "cf-connecting-ip": "203.0.113.77" };
      const open = await createSession({ open: true });
      const unknown = codeOtherThan(open.code);

      for (let i = 0; i < 3; i++) {
        const miss = await call("POST", routes.join(unknown), { headers: guesser, json: {} });
        expect(miss.status).toBe(401);
      }
      // Over the allowance, even a live code is refused to that network, until
      // its oldest failure is an hour old...
      const blocked = await call("POST", routes.join(open.code), { headers: guesser, json: {} });
      expect(blocked.status).toBe(429);
      const refusal = await refusalOf(blocked);
      expect(refusal.code).toBe("ENTRY_BLOCKED");
      expect(refusal.retryAfter).toBeGreaterThan(3_590);
      expect(refusal.retryAfter).toBeLessThanOrEqual(3_600);
      expect(blocked.headers.get("retry-after")).toBe(String(refusal.retryAfter));
      // ...and only to that network.
      const other = await call("POST", routes.join(open.code), {
        headers: { "cf-connecting-ip": "203.0.113.78" },
        json: {},
      });
      expect(other.status).toBe(200);
    });
  });

  it("blocks a network for an hour after a burst of failed entries", async () => {
    await withBurst(3, async () => {
      const guesser = { "cf-connecting-ip": "203.0.113.80" };
      const open = await createSession({ open: true });
      const unknown = codeOtherThan(open.code);

      for (let i = 0; i < 3; i++) {
        const miss = await call("POST", routes.join(unknown), { headers: guesser, json: {} });
        expect(miss.status).toBe(401);
      }
      // Well under the hourly allowance, the burst alone blocks the network,
      // for the right code as well...
      const blocked = await call("POST", routes.join(open.code), { headers: guesser, json: {} });
      expect(blocked.status).toBe(429);
      const refusal = await refusalOf(blocked);
      expect(refusal.code).toBe("ENTRY_BLOCKED");
      expect(refusal.retryAfter).toBeGreaterThan(3_590);
      expect(refusal.retryAfter).toBeLessThanOrEqual(3_600);
      // ...and only that network.
      const other = await call("POST", routes.join(open.code), {
        headers: { "cf-connecting-ip": "203.0.113.81" },
        json: {},
      });
      expect(other.status).toBe(200);
    });
  });

  it("does not lengthen a block for the attempts it refuses, and lets the network in when it ends", async () => {
    await withBurst(2, async () => {
      const address = "203.0.113.82";
      const guesser = { "cf-connecting-ip": address };
      const network = await hashIp(env.IP_HASH_KEY, networkOf(address));
      const open = await createSession({ open: true });
      const unknown = codeOtherThan(open.code);
      for (let i = 0; i < 2; i++) {
        await call("POST", routes.join(unknown), { headers: guesser, json: {} });
      }
      const blockOf = () =>
        env.DB.prepare("SELECT until FROM entry_blocks WHERE ip_hash = ?")
          .bind(network)
          .first<{ until: number }>();
      const missesOf = async () =>
        (await env.DB.prepare("SELECT COUNT(*) AS n FROM entry_misses WHERE ip_hash = ?")
          .bind(network)
          .first<{ n: number }>())!.n;
      const block = await blockOf();
      expect(block?.until).toBeGreaterThan(Date.now() + 3_590_000);
      expect(await missesOf()).toBe(2);

      for (let i = 0; i < 3; i++) {
        const refused = await call("POST", routes.join(unknown), { headers: guesser, json: {} });
        expect(refused.status).toBe(429);
      }
      expect(await missesOf()).toBe(2);
      expect((await blockOf())?.until).toBe(block?.until);

      // An hour later the block is over, and the right code gets in.
      await env.DB.prepare("UPDATE entry_blocks SET until = ? WHERE ip_hash = ?")
        .bind(Date.now() - 1, network)
        .run();
      const after = await call("POST", routes.join(open.code), { headers: guesser, json: {} });
      expect(after.status).toBe(200);
    });
  });

  it("counts wrong secrets as well as unknown codes, but not what a session refuses for itself", async () => {
    await withMissAllowance(2, async () => {
      const guesser = { "cf-connecting-ip": "203.0.113.79" };
      const locked = await createSession({ open: true });
      await call("POST", routes.lock(locked.code), { ticket: locked.owner });
      for (let i = 0; i < 3; i++) {
        const refused = await call("POST", routes.join(locked.code), {
          headers: guesser,
          json: {},
        });
        expect(refused.status).toBe(423);
      }
      const password = await createSession({ password: "a long one" });
      for (let i = 0; i < 2; i++) {
        await call("POST", routes.join(password.code), {
          headers: guesser,
          json: { accessToken: wrongToken() },
        });
      }
      const after = await call("POST", routes.join(password.code), {
        headers: guesser,
        json: { accessToken: password.accessToken },
      });
      expect(after.status).toBe(429);
    });
  });
});

describe("tickets", () => {
  it("are refused when missing, forged, or issued for another session", async () => {
    const first = await createSession();
    const second = await createSession();
    const missing = await call("GET", routes.session(first.code));
    expect(missing.status).toBe(401);
    expect(await errorCode(missing)).toBe("TICKET_INVALID");

    const forged = await call("GET", routes.session(first.code), { ticket: "t1.aaaa.bbbb" });
    expect(forged.status).toBe(401);

    const borrowed = await call("GET", routes.session(first.code), { ticket: second.owner });
    expect(borrowed.status).toBe(401);
  });

  it("refuse paths that do not carry a session code", async () => {
    expect((await call("GET", "/api/sessions/12ab5678")).status).toBe(400);
    expect((await call("GET", "/api/sessions/01234567/access")).status).toBe(400);
    expect((await call("GET", "/api/nothing-here")).status).toBe(404);
  });
});

describe("the owner's switch", () => {
  it("locks members out at once and lets them back in when unlocked", async () => {
    const session = await createSession();
    const member = await join(session);

    const memberLock = await call("POST", routes.lock(session.code), { ticket: member });
    expect(memberLock.status).toBe(403);
    expect(await errorCode(memberLock)).toBe("OWNER_ONLY");

    expect((await call("POST", routes.lock(session.code), { ticket: session.owner })).status).toBe(
      200,
    );
    const refused = await call("GET", routes.session(session.code), { ticket: member });
    expect(refused.status).toBe(423);
    expect(await errorCode(refused)).toBe("SESSION_LOCKED");
    expect((await view(session.code, session.owner)).state).toBe("locked");

    // A correct token is recognised, but entry stays closed while locked.
    const late = await call("POST", routes.join(session.code), {
      json: { accessToken: session.accessToken },
    });
    expect(late.status).toBe(423);

    await call("POST", routes.unlock(session.code), { ticket: session.owner });
    expect((await view(session.code, member)).state).toBe("active");
  });

  it("destroys the session: every ticket stops working and the code is denied", async () => {
    const session = await createSession();
    const member = await join(session);

    const memberDestroy = await call("DELETE", routes.session(session.code), { ticket: member });
    expect(memberDestroy.status).toBe(403);

    expect(
      (await call("DELETE", routes.session(session.code), { ticket: session.owner })).status,
    ).toBe(200);
    for (const ticket of [member, session.owner]) {
      const response = await call("GET", routes.session(session.code), { ticket });
      expect(response.status).toBe(401);
      expect(await errorCode(response)).toBe("TICKET_INVALID");
    }
    const again = await call("POST", routes.join(session.code), {
      json: { accessToken: session.accessToken },
    });
    expect(again.status).toBe(401);
    expect(await errorCode(again)).toBe("ACCESS_DENIED");
  });
});
