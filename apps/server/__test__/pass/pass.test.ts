import { env, exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  ActivatePassResponse,
  ConfigResponse,
  CreateSessionResponse,
  OrderResponse,
  PassView,
  SessionView,
} from "../../src/shared/contract";
import { plusPrice, routes } from "../../src/shared/contract";
import { blobKeys } from "../../src/modules/storage";
import {
  CHUNK_OVERHEAD_BYTES,
  chunkCount,
  MAX_CHUNK_SIZE,
  randomBytes,
  toBase64Url,
  toHex,
} from "../../src/shared/protocol";
import { OrderService } from "../../src/features/orders/orders.service";
import { RetentionService } from "../../src/features/retention/retention.service";
import {
  call,
  createSession,
  dataOf,
  declareFile,
  errorCode,
  putChunk,
  sessionUid,
  setSetting,
  storedKeys,
  uploadAll,
  view,
} from "../helpers";

const DAY = 24 * 60 * 60 * 1000;
const GIB = 1024 ** 3;

interface Choice {
  days: number;
  storageBytes: number;
}

const WEEK_100GB: Choice = { days: 7, storageBytes: 100 * GIB };

async function buy(choice: Choice): Promise<OrderResponse> {
  const response = await call("POST", routes.orders(), { json: choice });
  expect(response.status).toBe(201);
  return dataOf<OrderResponse>(response);
}

async function pay(orderId: string): Promise<void> {
  const response = await call("POST", routes.simulatedPayment(orderId));
  expect(response.status).toBe(200);
}

async function boughtKey(choice: Choice = WEEK_100GB): Promise<string> {
  const order = await buy(choice);
  await pay(order.orderId);
  return order.key;
}

async function activate(key: string, label = "Test device"): Promise<Response> {
  return call("POST", routes.passActivate(), { json: { key, label } });
}

async function activated(key: string, label?: string): Promise<ActivatePassResponse> {
  const response = await activate(key, label);
  expect(response.status).toBe(201);
  return dataOf<ActivatePassResponse>(response);
}

function passView(token: string): Promise<Response> {
  return call("GET", routes.pass(), { headers: { authorization: `Bearer ${token}` } });
}

async function sentBy(token: string): Promise<number> {
  return (await dataOf<PassView>(await passView(token))).storage.used;
}

function declareOnly(code: string, ticket: string, size: number): Promise<Response> {
  return call("POST", routes.files(code), {
    ticket,
    json: {
      fileId: toHex(randomBytes(16)),
      kind: "file",
      chunkSize: MAX_CHUNK_SIZE,
      chunks: chunkCount(size, MAX_CHUNK_SIZE),
      size,
      meta: toBase64Url(randomBytes(285)),
    },
  });
}

afterEach(() => {
  vi.useRealTimers();
});

describe("the paid plan", () => {
  it("is offered as a choice of days and space, with how its price follows", async () => {
    const config = await dataOf<ConfigResponse>(await call("GET", routes.config()));
    expect(config.upgrade).not.toBeNull();
    const upgrade = config.upgrade!;
    expect(upgrade.payment).toBe("simulated");
    expect(upgrade.passDevices).toBe(3);
    expect(upgrade.days).toEqual({ min: 1, max: 30 });
    expect(upgrade.storageSteps).toEqual(
      [100, 200, 300, 500, 750, 1024, 1536, 2048].map((gib) => gib * GIB),
    );
    expect(plusPrice(upgrade.price, 1, 100 * GIB)).toBe(15000);
  });

  it("is sold as a key for the days and space chosen, at the server's price", async () => {
    const config = await dataOf<ConfigResponse>(await call("GET", routes.config()));
    const order = await buy({ days: 7, storageBytes: 500 * GIB });
    expect(order.amountVnd).toBe(plusPrice(config.upgrade!.price, 7, 500 * GIB));
    expect(order.amountVnd).toBe(167000);
    expect(order.days).toBe(7);
    expect(order.storageBytes).toBe(500 * GIB);
    expect(order.reference).toMatch(/^OS[0-9A-Z]{8}$/);
    expect(order.key).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){4}$/);
    expect(order.payment).toEqual({ kind: "simulated" });

    const row = await env.DB.prepare(
      "SELECT days, storage_bytes, amount_vnd, state FROM orders WHERE id = ?",
    )
      .bind(order.orderId)
      .first();
    expect(row).toEqual({
      days: 7,
      storage_bytes: 500 * GIB,
      amount_vnd: 167000,
      state: "pending",
    });

    const early = await activate(order.key);
    expect(early.status).toBe(402);
    expect(await errorCode(early)).toBe("PASS_UNPAID");

    const before = Date.now();
    await pay(order.orderId);
    await pay(order.orderId);

    const { token, pass } = await activated(order.key.toLowerCase(), "Chrome · macOS");
    expect(token).toMatch(/^p1\./);
    expect(pass.state).toBe("active");
    expect(pass.expiresAt).toBeGreaterThanOrEqual(before + 7 * DAY);
    expect(pass.expiresAt).toBeLessThan(before + 7 * DAY + 60_000);
    expect(pass.storage).toEqual({ used: 0, max: 500 * GIB });
    expect(pass.limits).toEqual({ maxSessionBytes: 500 * GIB });
    expect(pass.devices).toEqual([
      expect.objectContaining({ label: "Chrome · macOS", current: true }),
    ]);

    const stored = JSON.stringify(
      await env.DB.prepare("SELECT * FROM passes p JOIN pass_devices d ON d.pass_id = p.id").all(),
    );
    expect(stored).not.toContain(order.key.replaceAll("-", ""));
    expect(stored).not.toContain(token);
  });

  it("refuses days or space that are not on sale, and a key that does not exist", async () => {
    for (const choice of [
      { days: 31, storageBytes: 100 * GIB },
      { days: 1, storageBytes: 150 * GIB },
      { days: 1, storageBytes: 100 * GIB + 1 },
      { days: 1, storageBytes: 4096 * GIB },
    ]) {
      const response = await call("POST", routes.orders(), { json: choice });
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe("BAD_REQUEST");
    }
    for (const body of [
      { days: 0, storageBytes: 100 * GIB },
      { days: 1.5, storageBytes: 100 * GIB },
      { days: 1 },
    ]) {
      const response = await call("POST", routes.orders(), { json: body });
      expect(response.status).toBe(422);
      expect(await errorCode(response)).toBe("VALIDATION_FAILED");
    }

    const wrong = await activate("0000-0000-0000-0000-0000");
    expect(wrong.status).toBe(401);
    expect(await errorCode(wrong)).toBe("ACCESS_DENIED");
    const malformed = await activate("not a key");
    expect(await errorCode(malformed)).toBe("ACCESS_DENIED");
  });

  it("prices from the settings, and an order keeps the amount it was placed at", async () => {
    await setSetting("plus_price", {
      perDayVnd: 20000,
      perGibDayVnd: 0,
      dayExponent: 1,
      roundVnd: 1000,
    });
    const order = await buy({ days: 3, storageBytes: 100 * GIB });
    expect(order.amountVnd).toBe(60000);

    await setSetting("plus_price", {
      perDayVnd: 10000,
      perGibDayVnd: 50,
      dayExponent: 0.8,
      roundVnd: 1000,
    });
    await pay(order.orderId);
    const { pass } = await activated(order.key);
    expect(pass.state).toBe("active");
  });

  it("settles only a payment of exactly the order's amount, through its provider", async () => {
    const order = await buy({ days: 1, storageBytes: 100 * GIB });
    const orders = new OrderService(env);
    await expect(
      orders.settle(order.reference, { amountVnd: order.amountVnd - 1000, provider: "simulated" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      orders.settle(order.reference, { amountVnd: order.amountVnd, provider: "bank" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      orders.settle("OS00000000", { amountVnd: order.amountVnd, provider: "simulated" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await errorCode(await activate(order.key))).toBe("PASS_UNPAID");

    await orders.settle(order.reference, { amountVnd: order.amountVnd, provider: "simulated" });
    expect((await activated(order.key)).pass.state).toBe("active");
  });

  it("settles a simulated payment only on a local address", async () => {
    const order = await buy({ days: 1, storageBytes: 100 * GIB });
    const response = await exports.default.fetch(
      new Request(`https://onesend.example${routes.simulatedPayment(order.orderId)}`, {
        method: "POST",
      }),
    );
    expect(response.status).toBe(404);
    expect(await errorCode(await activate(order.key))).toBe("PASS_UNPAID");
  });

  it("forgets an order that is never paid, and its key, after a week", async () => {
    const order = await buy({ days: 1, storageBytes: 100 * GIB });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 8 * DAY);
    await new RetentionService(env).sweepRetention();
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM orders WHERE id = ?")
      .bind(order.orderId)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
    expect(await errorCode(await activate(order.key))).toBe("ACCESS_DENIED");
  });
});

describe("a key's devices", () => {
  it("are at most three; signing one out makes room for another", async () => {
    const key = await boughtKey();
    const first = await activated(key, "Laptop");
    await activated(key, "Phone");
    await activated(key, "Tablet");

    const fourth = await activate(key, "Office PC");
    expect(fourth.status).toBe(403);
    expect(await errorCode(fourth)).toBe("LIMIT_DEVICES");

    const lookup = await call("POST", routes.passLookup(), { json: { key } });
    const listed = await dataOf<PassView>(lookup);
    expect(listed.devices.map((device) => device.label)).toEqual(["Laptop", "Phone", "Tablet"]);
    expect(listed.devices.every((device) => !device.current)).toBe(true);

    const laptop = listed.devices[0]!;
    const revoked = await call("POST", routes.passDeviceRevoke(laptop.id), { json: { key } });
    expect(revoked.status).toBe(200);
    await activated(key, "Office PC");

    const gone = await passView(first.token);
    expect(gone.status).toBe(401);
    expect(await errorCode(gone)).toBe("TICKET_INVALID");
  });

  it("can sign themselves out with their own token", async () => {
    const key = await boughtKey();
    const { token, pass } = await activated(key);
    const own = pass.devices[0]!;
    const response = await call("POST", routes.passDeviceRevoke(own.id), {
      headers: { authorization: `Bearer ${token}` },
      json: {},
    });
    expect(response.status).toBe(200);
    expect((await passView(token)).status).toBe(401);
  });

  it("cannot be signed out by another key", async () => {
    const mine = await activated(await boughtKey());
    const other = await boughtKey();
    const response = await call("POST", routes.passDeviceRevoke(mine.pass.devices[0]!.id), {
      json: { key: other },
    });
    expect(response.status).toBe(404);
    expect((await passView(mine.token)).status).toBe(200);
  });
});

describe("sessions created with a key", () => {
  it("get the key's space and keep their files until the key ends", async () => {
    const { token, pass } = await activated(await boughtKey({ days: 7, storageBytes: 300 * GIB }));
    const session = await createSession({ passToken: token });
    const created: CreateSessionResponse = session.created;
    expect(created.planId).toBe("plus");
    expect(created.limits.maxSessionBytes).toBe(300 * GIB);
    expect(created.expiresAt).toBe(pass.expiresAt);

    const seen: SessionView = await view(session.code, session.owner);
    expect(seen.planId).toBe("plus");
    expect(seen.limits).toEqual({ maxSessionBytes: 300 * GIB });

    const free = await createSession();
    expect(free.created.planId).toBe("free");
    expect(free.created.limits.maxSessionBytes).toBe(2 * GIB);
    expect(free.created.expiresAt).toBeLessThanOrEqual(Date.now() + 3 * 60 * 60 * 1000);
  });

  it("live at least a day, however soon the key ends", async () => {
    const { token, pass } = await activated(await boughtKey({ days: 1, storageBytes: 100 * GIB }));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(pass.expiresAt - 60 * 60 * 1000);
    const before = Date.now();
    const session = await createSession({ passToken: token });
    expect(session.created.expiresAt).toBeGreaterThanOrEqual(before + DAY);
    expect(session.created.expiresAt).toBeGreaterThan(pass.expiresAt);
  });

  it("never outlive the longest a session may live", async () => {
    await setSetting("max_session_days", 5);
    const { token } = await activated(await boughtKey({ days: 7, storageBytes: 100 * GIB }));
    const before = Date.now();
    const session = await createSession({ passToken: token });
    expect(session.created.expiresAt).toBeGreaterThanOrEqual(before + 5 * DAY);
    expect(session.created.expiresAt).toBeLessThanOrEqual(Date.now() + 5 * DAY);
  });

  it("are refused once the key has run out", async () => {
    const { token } = await activated(await boughtKey({ days: 1, storageBytes: 100 * GIB }));
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 2 * DAY);
    await expect(createSession({ passToken: token })).rejects.toThrow(/403.*PASS_EXPIRED/);
    const seen = await dataOf<PassView>(await passView(token));
    expect(seen.state).toBe("expired");
  });

  it("share the key's space, counted as files are declared", async () => {
    const { token } = await activated(await boughtKey());
    const one = await createSession({ passToken: token });
    const two = await createSession({ passToken: token });

    expect((await declareOnly(one.code, one.owner, 60 * GIB)).status).toBe(201);
    const refused = await declareOnly(two.code, two.owner, 50 * GIB);
    expect(refused.status).toBe(403);
    expect(await errorCode(refused)).toBe("LIMIT_PASS_BYTES");
    expect((await declareOnly(two.code, two.owner, 30 * GIB)).status).toBe(201);

    const used = await sentBy(token);
    expect(used).toBeGreaterThanOrEqual(90 * GIB);
    expect(used).toBeLessThan(91 * GIB);
  });

  it("keep counting a file that arrived after it is deleted, and give back what never did", async () => {
    const { token } = await activated(await boughtKey());
    const session = await createSession({ passToken: token });

    const arrived = await declareFile(session.code, session.owner, 200_000);
    await uploadAll(session.code, arrived);
    const afterArrived = await sentBy(token);
    expect(afterArrived).toBeGreaterThan(200_000);
    const removed = await call("DELETE", routes.file(session.code, arrived.fileId), {
      ticket: session.owner,
    });
    expect(removed.status).toBe(200);
    expect(await sentBy(token)).toBe(afterArrived);

    expect((await declareOnly(session.code, session.owner, 10 * GIB)).status).toBe(201);
    expect(await sentBy(token)).toBeGreaterThan(afterArrived + 10 * GIB - 1);
    const { files } = await view(session.code, session.owner);
    const waiting = files.find((file) => file.id !== arrived.fileId)!;
    await call("DELETE", routes.file(session.code, waiting.id), { ticket: session.owner });
    expect(await sentBy(token)).toBe(afterArrived);

    const half = await declareFile(session.code, session.owner, 4 * 64 * 1024);
    const counted = await sentBy(token);
    for (const index of [0, 1]) {
      expect((await putChunk(session.code, half, index, half.chunks[index]!)).status).toBe(200);
    }
    expect(
      (await call("DELETE", routes.session(session.code), { ticket: session.owner })).status,
    ).toBe(200);
    const left = await sentBy(token);
    expect(left).toBeLessThan(counted);
    expect(left).toBe(afterArrived + half.chunks[0]!.length + half.chunks[1]!.length);
  });

  it("get nothing back for a chunk that arrived and was sent again smaller", async () => {
    const { token } = await activated(await boughtKey());
    const session = await createSession({ passToken: token });
    const empty = new Uint8Array(CHUNK_OVERHEAD_BYTES);
    const remove = (fileId: string) =>
      call("DELETE", routes.file(session.code, fileId), { ticket: session.owner });

    const file = await declareFile(session.code, session.owner, 200_000);
    await uploadAll(session.code, file);
    const afterOne = await sentBy(token);
    for (const index of file.chunks.keys()) {
      expect((await putChunk(session.code, file, index, empty)).status).toBe(200);
    }
    await remove(file.fileId);
    expect(await sentBy(token)).toBe(afterOne);

    const other = await declareFile(session.code, session.owner, 200_000);
    const afterTwo = await sentBy(token);
    for (const index of other.chunks.keys()) await putChunk(session.code, other, index, empty);
    await call("POST", routes.lock(session.code), { ticket: session.owner });
    for (const [index, chunk] of other.chunks.entries()) {
      expect((await putChunk(session.code, other, index, chunk)).status).toBe(409);
    }
    await call("POST", routes.unlock(session.code), { ticket: session.owner });
    await remove(other.fileId);
    expect(await sentBy(token)).toBe(afterTwo);
  });

  it("store nothing of a file the key has no room for", async () => {
    const { token } = await activated(await boughtKey());
    const one = await createSession({ passToken: token });
    const two = await createSession({ passToken: token });
    expect((await declareOnly(one.code, one.owner, 60 * GIB)).status).toBe(201);
    const refused = await declareOnly(two.code, two.owner, 50 * GIB);
    expect(await errorCode(refused)).toBe("LIMIT_PASS_BYTES");

    const uid = await sessionUid(two.code);
    expect(await storedKeys(blobKeys.session(uid))).toEqual([blobKeys.slot(uid)]);
  });

  it("are not counted against the free daily allowance", async () => {
    const { token } = await activated(await boughtKey());
    const session = await createSession({ passToken: token });
    await setSetting("max_free_upload_bytes_per_day", 1);
    await setSetting("max_free_upload_bytes_per_network_per_day", 1);
    try {
      expect((await declareOnly(session.code, session.owner, 10 * GIB)).status).toBe(201);
      const free = await createSession();
      const refused = await declareOnly(free.code, free.owner, 1000);
      expect(refused.status).toBe(429);
    } finally {
      await setSetting("max_free_upload_bytes_per_day", 1024 ** 4);
      await setSetting("max_free_upload_bytes_per_network_per_day", 20 * GIB);
    }
  });

  it("get back what never arrived of files deleted together, and only theirs", async () => {
    const { token } = await activated(await boughtKey());
    const session = await createSession({ passToken: token });

    expect((await declareOnly(session.code, session.owner, 30 * GIB)).status).toBe(201);
    const [kept] = (await view(session.code, session.owner)).files;
    const withKeptOnly = await sentBy(token);
    for (let index = 0; index < 120; index++) {
      expect((await declareOnly(session.code, session.owner, 1000)).status).toBe(201);
    }
    expect(await sentBy(token)).toBeGreaterThan(withKeptOnly);

    const { files } = await view(session.code, session.owner);
    const removed = await call("POST", routes.deleteFiles(session.code), {
      ticket: session.owner,
      json: { fileIds: files.filter((file) => file.id !== kept!.id).map((file) => file.id) },
    });
    expect(removed.status).toBe(200);
    expect(await sentBy(token)).toBe(withKeptOnly);
  });
});
