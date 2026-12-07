import type {
  ActivatePassResponse,
  ConfigResponse,
  OrderResponse,
  OrderStatus,
} from "@onesend/shared/contract";
import { routes } from "@onesend/shared/contract";
import { toHex, utf8 } from "@onesend/shared/protocol";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { app } from "../../src/app";
import { dataOf, errorCode, setSetting } from "../helpers";

/**
 * Payment by bank transfer, confirmed by SePay's notices. The shared test
 * setup sells with the simulated payment; these tests call the app with SePay
 * configured instead, and sign notices the way SePay does.
 */
const SECRET = "test-sepay-webhook-secret";
const ACCOUNT = "0123456789";
// Defined, not assigned: an assignment would pass through to the shared `env`
// behind it and switch every other test in this file to SePay too.
const withSepay = Object.create(env, {
  PAYMENT: { value: "sepay" },
  SEPAY_BANK_BIN: { value: "970422" },
  SEPAY_BANK_NAME: { value: "MB" },
  SEPAY_ACCOUNT_NUMBER: { value: ACCOUNT },
  SEPAY_ACCOUNT_NAME: { value: "NGUYEN VAN A" },
  SEPAY_WEBHOOK_SECRET: { value: SECRET },
}) as Env;

const context = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

const GIB = 1024 ** 3;

function send(
  method: string,
  path: string,
  options: {
    json?: unknown;
    body?: string;
    headers?: Record<string, string>;
    environment?: Env;
  } = {},
): Promise<Response> {
  const headers = new Headers(options.headers);
  let body = options.body;
  if (options.json !== undefined) {
    body = JSON.stringify(options.json);
    headers.set("content-type", "application/json");
  }
  return Promise.resolve(
    app.fetch(
      new Request(`https://onesend.test${path}`, { method, headers, body }),
      options.environment ?? withSepay,
      context,
    ),
  );
}

async function buy(chatRef?: string): Promise<OrderResponse> {
  const response = await send("POST", routes.orders(), {
    json: { days: 7, storageBytes: 100 * GIB, chatRef },
  });
  expect(response.status).toBe(201);
  return dataOf<OrderResponse>(response);
}

/** A transfer notice as SePay sends it (the fields its documentation lists). */
function transfer(fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 92704,
    gateway: "MBBank",
    transactionDate: "2026-12-04 21:30:00",
    accountNumber: ACCOUNT,
    subAccount: "",
    code: null,
    content: "",
    transferType: "in",
    description: "",
    transferAmount: 0,
    accumulated: 0,
    referenceCode: "MBVCB.3278907687",
    ...fields,
  };
}

async function signature(timestamp: string, body: string, secret = SECRET): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    utf8(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, utf8(`${timestamp}.${body}`));
  return `sha256=${toHex(new Uint8Array(mac))}`;
}

async function notify(
  notice: Record<string, unknown>,
  options: { secret?: string; at?: number; environment?: Env } = {},
): Promise<Response> {
  const body = JSON.stringify(notice);
  const timestamp = String(Math.floor((options.at ?? Date.now()) / 1000));
  return send("POST", routes.sepayNotice(), {
    body,
    environment: options.environment,
    headers: {
      "content-type": "application/json",
      "x-sepay-timestamp": timestamp,
      "x-sepay-signature": await signature(timestamp, body, options.secret),
    },
  });
}

async function stateOf(orderId: string): Promise<OrderStatus["state"]> {
  return (await dataOf<OrderStatus>(await send("GET", routes.order(orderId)))).state;
}

async function activate(key: string): Promise<Response> {
  return send("POST", routes.passActivate(), { json: { key, label: "Test device" } });
}

describe("payment by bank transfer through SePay", () => {
  it("asks for a transfer of the order's amount with its reference, as text and as a VietQR code", async () => {
    const order = await buy();
    expect(order.payment).toMatchObject({
      kind: "transfer",
      bankName: "MB",
      accountNumber: ACCOUNT,
      accountName: "NGUYEN VAN A",
      amountVnd: order.amountVnd,
      memo: order.reference,
    });
    if (order.payment.kind !== "transfer") throw new Error("not a transfer");
    expect(order.payment.qr).toContain(
      `000697042201${String(ACCOUNT.length).padStart(2, "0")}${ACCOUNT}`,
    );
    expect(order.payment.qr).toContain(
      `54${String(order.amountVnd).length.toString().padStart(2, "0")}${order.amountVnd}`,
    );
    expect(order.payment.qr).toContain(order.reference);

    const config = await dataOf<{ upgrade: { payment: string } }>(
      await send("GET", routes.config()),
    );
    expect(config.upgrade.payment).toBe("sepay");
  });

  it("settles the order when SePay reports a transfer of its amount carrying its reference", async () => {
    const order = await buy();
    expect(await stateOf(order.orderId)).toBe("pending");
    expect(await errorCode(await activate(order.key))).toBe("PASS_UNPAID");

    // Banks add their own words around the content and may change its case.
    const response = await notify(
      transfer({
        transferAmount: order.amountVnd,
        content: `MBVCB.3278907687.${order.reference.toLowerCase()}.CT tu 0011223344 toi ${ACCOUNT}`,
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });

    expect(await stateOf(order.orderId)).toBe("paid");
    const activated = await activate(order.key);
    expect(activated.status).toBe(201);
    expect((await dataOf<ActivatePassResponse>(activated)).pass.state).toBe("active");
  });

  it("adds the key's days once when the same notice comes twice", async () => {
    const order = await buy();
    const notice = transfer({ transferAmount: order.amountVnd, content: order.reference });
    expect((await notify(notice)).status).toBe(200);
    const first = await env.DB.prepare(
      "SELECT expires_at FROM passes WHERE id = (SELECT pass_id FROM orders WHERE id = ?)",
    )
      .bind(order.orderId)
      .first<{ expires_at: number }>();
    expect((await notify(notice)).status).toBe(200);
    const second = await env.DB.prepare(
      "SELECT expires_at FROM passes WHERE id = (SELECT pass_id FROM orders WHERE id = ?)",
    )
      .bind(order.orderId)
      .first<{ expires_at: number }>();
    expect(second?.expires_at).toBe(first?.expires_at);
  });

  it("settles nothing for a different amount, another account, money going out or no reference, and still acknowledges", async () => {
    const order = await buy();
    const notices = [
      transfer({ transferAmount: order.amountVnd - 1000, content: order.reference }),
      transfer({ transferAmount: order.amountVnd + 1000, content: order.reference }),
      transfer({ transferAmount: order.amountVnd, content: order.reference, accountNumber: "999" }),
      transfer({ transferAmount: order.amountVnd, content: order.reference, transferType: "out" }),
      transfer({ transferAmount: order.amountVnd, content: "chuyen tien" }),
      transfer({ transferAmount: order.amountVnd, content: "OS00000000" }),
    ];
    for (const notice of notices) {
      const response = await notify(notice);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true });
    }
    expect(await stateOf(order.orderId)).toBe("pending");
  });

  it("refuses a notice not signed with the webhook's key, not signed now, or not signed at all", async () => {
    const order = await buy();
    const notice = transfer({ transferAmount: order.amountVnd, content: order.reference });

    expect((await notify(notice, { secret: "another-secret" })).status).toBe(400);
    expect((await notify(notice, { at: Date.now() - 10 * 60 * 1000 })).status).toBe(400);
    expect((await notify(notice, { at: Date.now() + 10 * 60 * 1000 })).status).toBe(400);
    const unsigned = await send("POST", routes.sepayNotice(), { json: notice });
    expect(unsigned.status).toBe(400);

    // A body changed after signing is refused too.
    const body = JSON.stringify(notice);
    const timestamp = String(Math.floor(Date.now() / 1000));
    const forged = await send("POST", routes.sepayNotice(), {
      body: JSON.stringify({ ...notice, transferAmount: 1 }),
      headers: {
        "content-type": "application/json",
        "x-sepay-timestamp": timestamp,
        "x-sepay-signature": await signature(timestamp, body),
      },
    });
    expect(forged.status).toBe(400);

    expect(await stateOf(order.orderId)).toBe("pending");
  });

  it("has no notice route on an instance that does not take SePay payments", async () => {
    const response = await notify(transfer(), { environment: env });
    expect(response.status).toBe(404);
  });

  it("does not know an order it never made", async () => {
    const response = await send("GET", routes.order(crypto.randomUUID()));
    expect(response.status).toBe(404);
  });
});

describe("donations by bank transfer", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await setSetting("donation_memo", "");
  });

  async function donation(): Promise<ConfigResponse["sponsorship"]["donation"]> {
    const response = await send("GET", routes.config());
    expect(response.status).toBe(200);
    return (await dataOf<ConfigResponse>(response)).sponsorship.donation;
  }

  /** The events logged while `run` ran. */
  async function logged(run: () => Promise<void>): Promise<string[]> {
    const lines: string[] = [];
    const keep = (line: unknown) => {
      lines.push(String(line));
    };
    vi.spyOn(console, "log").mockImplementation(keep);
    vi.spyOn(console, "warn").mockImplementation(keep);
    await run();
    vi.restoreAllMocks();
    const events: string[] = [];
    for (const line of lines) {
      try {
        events.push(String((JSON.parse(line) as { event?: unknown }).event));
      } catch {
        // Not one of the app's structured lines.
      }
    }
    return events;
  }

  it("offers the account orders are paid to once the operator sets the donation content", async () => {
    expect(await donation()).toBeNull();

    await setSetting("donation_memo", "UNG HO ONESEND");
    expect(await donation()).toEqual({
      bankName: "MB",
      bankBin: "970422",
      accountNumber: ACCOUNT,
      accountName: "NGUYEN VAN A",
      memo: "UNG HO ONESEND",
    });

    // Content a bank would change offers no transfer, instead of a code that misleads.
    await setSetting("donation_memo", "Ủng hộ onesend");
    expect(await donation()).toBeNull();
  });

  it("logs a transfer carrying the donation content as a donation, and settles nothing", async () => {
    await setSetting("donation_memo", "UNG HO ONESEND");
    const order = await buy();
    const events = await logged(async () => {
      const response = await notify(
        transfer({ transferAmount: 50000, content: "MBVCB.3278907687.UNG HO ONESEND.CT tu 0011" }),
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true });
    });
    expect(events).toContain("payment.donation");
    expect(events).not.toContain("payment.unmatched");
    expect(await stateOf(order.orderId)).toBe("pending");
  });

  it("still pays an order whose reference a transfer carries beside the donation content", async () => {
    await setSetting("donation_memo", "UNG HO ONESEND");
    const order = await buy();
    const response = await notify(
      transfer({ transferAmount: order.amountVnd, content: `${order.reference} UNG HO ONESEND` }),
    );
    expect(response.status).toBe(200);
    expect(await stateOf(order.orderId)).toBe("paid");
  });

  it("keeps a transfer without the donation content for the owner to pay back", async () => {
    const events = await logged(async () => {
      // Without donation content set, nothing is taken for a donation.
      const response = await notify(transfer({ transferAmount: 50000, content: "UNG HO ONESEND" }));
      expect(response.status).toBe(200);
    });
    expect(events).toContain("payment.unmatched");
    expect(events).not.toContain("payment.donation");
  });
});

describe("payment in the chat", () => {
  const CALLBACK = "https://chat.stepx.test/inbound/v1/ik_0123456789ABCDEF";
  const KEY = utf8("the callback key's own 32 bytes.");
  const withChat = Object.create(withSepay, {
    STEPX_CALLBACK_URL: { value: CALLBACK },
    STEPX_CALLBACK_SECRET: { value: `whsec_${btoa(String.fromCharCode(...KEY))}` },
  }) as Env;
  const CHAT = "SX7K2M9QH4";

  afterEach(async () => {
    vi.restoreAllMocks();
    await setSetting("donation_memo", "");
  });

  /** Stands in for StepX, which takes everything, unless told what to answer first. */
  function stepx(...first: number[]) {
    return vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(new Response(null, { status: first.shift() ?? 202 })),
      );
  }

  /** What StepX was told the last time, once the signature is checked as StepX checks it. */
  async function heard(fetched: ReturnType<typeof stepx>) {
    const request = new Request(...(fetched.mock.lastCall as Parameters<typeof fetch>));
    const id = request.headers.get("webhook-id")!;
    const timestamp = request.headers.get("webhook-timestamp")!;
    const body = await request.text();
    const key = await crypto.subtle.importKey(
      "raw",
      KEY,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign("HMAC", key, utf8(`${id}.${timestamp}.${body}`));
    expect(request.method).toBe("POST");
    expect(request.url).toBe(CALLBACK);
    expect(request.headers.get("content-type")).toBe("application/json");
    expect(Math.abs(Date.now() / 1000 - Number(timestamp))).toBeLessThan(10);
    expect(request.headers.get("webhook-signature")).toBe(
      `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`,
    );
    return { id, ...(JSON.parse(body) as { ref: string; event: string; data: unknown }) };
  }

  it("tells the conversation an order was placed in that it is paid, and forgets which it was", async () => {
    const fetched = stepx();
    const order = await buy(CHAT);
    const notice = transfer({ transferAmount: order.amountVnd, content: order.reference });
    await notify(notice, { environment: withChat });
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
    expect(await heard(fetched)).toEqual({
      id: `paid-${order.orderId}`,
      ref: CHAT,
      event: "payment.succeeded",
      data: { order: order.reference, amount: "72.000đ", days: 7, space: "100 GB" },
    });
    expect(await stateOf(order.orderId)).toBe("paid");
    const row = await env.DB.prepare("SELECT chat_ref FROM orders WHERE id = ?")
      .bind(order.orderId)
      .first<{ chat_ref: string | null }>();
    expect(row).toEqual({ chat_ref: null });

    // The same notice again is nothing new.
    await notify(notice, { environment: withChat });
    expect(fetched).toHaveBeenCalledOnce();
  });

  it("tells it of money that is not the order's amount, which pays nothing", async () => {
    const fetched = stepx();
    const order = await buy(CHAT);
    await notify(transfer({ transferAmount: 70_000, content: order.reference }), {
      environment: withChat,
    });
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
    expect(await heard(fetched)).toEqual({
      id: "mismatch-92704",
      ref: CHAT,
      event: "payment.mismatch",
      data: { order: order.reference, amount: "72.000đ", paid: "70.000đ" },
    });
    expect(await stateOf(order.orderId)).toBe("pending");
  });

  it("thanks for a gift in the conversation whose code follows the donation content", async () => {
    await setSetting("donation_memo", "NUOI CUN NAU");
    const fetched = stepx();
    await notify(
      transfer({ transferAmount: 20_000, content: `MBVCB.32789.nuoi cun nau ${CHAT}.CT tu 0011` }),
      { environment: withChat },
    );
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
    expect(await heard(fetched)).toEqual({
      id: "gift-92704",
      ref: CHAT,
      event: "donation.received",
      data: { amount: "20.000đ" },
    });
  });

  it("tries again when StepX does not take it, and the payment stands all the same", async () => {
    const fetched = stepx(503);
    const order = await buy(CHAT);
    await notify(transfer({ transferAmount: order.amountVnd, content: order.reference }), {
      environment: withChat,
    });
    expect(await stateOf(order.orderId)).toBe("paid");
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(2), { timeout: 5000 });
    expect(await heard(fetched)).toMatchObject({ ref: CHAT, event: "payment.succeeded" });
  });

  it("tells nobody of what was not paid for in the chat, or without a callback key", async () => {
    await setSetting("donation_memo", "NUOI CUN NAU");
    const fetched = stepx();
    const order = await buy();
    const inChat = await buy(CHAT);
    for (const [content, transferAmount, environment] of [
      [order.reference, 1, withChat],
      [order.reference, order.amountVnd, withChat],
      ["NUOI CUN NAU", 20_000, withChat],
      [inChat.reference, inChat.amountVnd, withSepay],
    ] as const) {
      await notify(transfer({ content, transferAmount }), { environment });
    }
    expect(await stateOf(inChat.orderId)).toBe("paid");
    expect(fetched).not.toHaveBeenCalled();
  });

  it("places no order for a conversation whose code is not one", async () => {
    const response = await send("POST", routes.orders(), {
      json: { days: 7, storageBytes: 100 * GIB, chatRef: "SX-or-anything" },
    });
    expect(response.status).toBe(422);
  });
});
