import type { ConfigResponse } from "@onesend/shared/contract";
import { routes } from "@onesend/shared/contract";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { call, dataOf, setSetting } from "../helpers";

const HOUR = 3_600_000;

/** The eight bytes every PNG starts with, then some of an image. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 1, 2]);

interface Row {
  id: string;
  name?: string;
  url?: string;
  logo?: Uint8Array;
  type?: string;
  from: number;
  to: number;
}

async function addSponsor(row: Row): Promise<void> {
  const logo = row.logo ?? PNG;
  await env.DB.prepare(
    `INSERT INTO sponsors (id, name, url, logo, logo_type, starts_at, ends_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      row.id,
      row.name ?? `Sponsor ${row.id}`,
      row.url ?? `https://${row.id}.example/?utm_source=onesend`,
      logo.slice().buffer,
      row.type ?? "image/png",
      row.from,
      row.to,
      Date.now(),
    )
    .run();
}

async function sponsorship(): Promise<ConfigResponse["sponsorship"]> {
  const response = await call("GET", routes.config());
  expect(response.status).toBe(200);
  return (await dataOf<ConfigResponse>(response)).sponsorship;
}

async function viewsOf(id: string): Promise<number> {
  const row = await env.DB.prepare(
    "SELECT coalesce(sum(views), 0) AS views FROM sponsor_views WHERE sponsor_id = ?",
  )
    .bind(id)
    .first<{ views: number }>();
  return row?.views ?? 0;
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sponsors"),
    env.DB.prepare("DELETE FROM sponsor_views"),
  ]);
  await setSetting("sponsor_contact", "");
  await setSetting("donation_memo", "");
});

describe("the sponsor slot in the public configuration", () => {
  it("is empty when no sponsor is shown and no contact is set", async () => {
    expect(await sponsorship()).toEqual({ sponsor: null, contact: null, donation: null });
  });

  it("offers no transfer for donations without a payment provider paid by transfer", async () => {
    // The shared test setup sells with the simulated payment, which has no account.
    await setSetting("donation_memo", "UNG HO ONESEND");
    expect((await sponsorship()).donation).toBeNull();
  });

  it("gives the contact address for the empty slot, https or mailto only", async () => {
    await setSetting("sponsor_contact", "mailto:sponsor@onesend.test");
    expect((await sponsorship()).contact).toBe("mailto:sponsor@onesend.test");

    await setSetting("sponsor_contact", "https://onesend.test/sponsor");
    expect((await sponsorship()).contact).toBe("https://onesend.test/sponsor");

    // Written by hand: a script address never reaches a page.
    await setSetting("sponsor_contact", "javascript:alert(1)");
    expect((await sponsorship()).contact).toBeNull();
  });

  it("shows the sponsor whose period covers now, and none before or after its period", async () => {
    const now = Date.now();
    await addSponsor({ id: "ended", from: now - 48 * HOUR, to: now - HOUR });
    await addSponsor({ id: "upcoming", from: now + HOUR, to: now + 48 * HOUR });
    expect((await sponsorship()).sponsor).toBeNull();

    await addSponsor({ id: "acme", name: "ACME", from: now - HOUR, to: now + HOUR });
    expect((await sponsorship()).sponsor).toEqual({
      id: "acme",
      name: "ACME",
      url: "https://acme.example/?utm_source=onesend",
    });
  });

  it("of two overlapping periods, shows the one that started last", async () => {
    const now = Date.now();
    await addSponsor({ id: "month", from: now - 10 * HOUR, to: now + 700 * HOUR });
    await addSponsor({ id: "week", from: now - HOUR, to: now + 160 * HOUR });
    expect((await sponsorship()).sponsor?.id).toBe("week");
  });

  it("hides a row written by hand that the wire schema refuses", async () => {
    const now = Date.now();
    // Passes the table's CHECK (it starts with https://) but is no address at all.
    await addSponsor({ id: "broken", url: "https://", from: now - HOUR, to: now + HOUR });
    expect((await sponsorship()).sponsor).toBeNull();
  });
});

describe("the sponsor's logo", () => {
  it("is served by this origin as an inert image, and each request counts one view", async () => {
    const now = Date.now();
    await addSponsor({ id: "acme", from: now - HOUR, to: now + HOUR });

    const response = await call("GET", routes.sponsorLogo("acme"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PNG);
    expect(await viewsOf("acme")).toBe(1);

    await (await call("GET", routes.sponsorLogo("acme"))).arrayBuffer();
    expect(await viewsOf("acme")).toBe(2);

    const day = new Date(now).toISOString().slice(0, 10);
    const row = await env.DB.prepare("SELECT day, views FROM sponsor_views WHERE sponsor_id = ?")
      .bind("acme")
      .first();
    expect(row).toEqual({ day, views: 2 });
  });

  it("is not served for a sponsor that is not shown now, and nothing is counted", async () => {
    const now = Date.now();
    await addSponsor({ id: "ended", from: now - 48 * HOUR, to: now - HOUR });
    await addSponsor({ id: "month", from: now - 10 * HOUR, to: now + 700 * HOUR });
    await addSponsor({ id: "week", from: now - HOUR, to: now + 160 * HOUR });

    for (const id of ["ended", "month", "nobody", "NOT-AN-ID", "a".repeat(41)]) {
      const response = await call("GET", routes.sponsorLogo(id));
      expect(response.status).toBe(404);
    }
    expect(await viewsOf("ended")).toBe(0);
    expect(await viewsOf("month")).toBe(0);
  });

  it("is not served when its bytes are not the image the row claims", async () => {
    const now = Date.now();
    const html = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    await addSponsor({ id: "html", logo: html, from: now - HOUR, to: now + HOUR });

    const response = await call("GET", routes.sponsorLogo("html"));
    expect(response.status).toBe(404);
    expect(await viewsOf("html")).toBe(0);
  });

  it("cannot be stored as SVG or larger than the limit", async () => {
    const now = Date.now();
    await expect(
      addSponsor({ id: "svg", type: "image/svg+xml", from: now - HOUR, to: now + HOUR }),
    ).rejects.toThrow(/CHECK constraint/);
    const large = new Uint8Array(100 * 1024 + 1);
    large.set(PNG);
    await expect(
      addSponsor({ id: "large", logo: large, from: now - HOUR, to: now + HOUR }),
    ).rejects.toThrow(/CHECK constraint/);
  });
});
