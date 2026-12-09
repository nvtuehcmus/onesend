import { createScheduledController } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it } from "vitest";

import type { ConfigResponse } from "../../src/shared/contract";
import { routes } from "../../src/shared/contract";
import {
  CHUNK_OVERHEAD_BYTES,
  chunkCount,
  randomBytes,
  toBase64Url,
  toHex,
} from "../../src/shared/protocol";
import { CRON } from "../../src/bootstrap/cron";
import jobs from "../../src/jobs";
import { call, CHUNK_SIZE, createSession, dataOf, errorCode, setSetting } from "../helpers";
import { utcDay } from "../../src/shared/util/time";

const TOTAL = "max_free_upload_bytes_per_day";
const PER_NETWORK = "max_free_upload_bytes_per_network_per_day";

afterEach(async () => {
  await setSetting(TOTAL, 1024 ** 4);
  await setSetting(PER_NETWORK, 20 * 1024 ** 3);
});

function counted(size: number): number {
  return size + chunkCount(size, CHUNK_SIZE) * CHUNK_OVERHEAD_BYTES;
}

function declareFrom(
  ip: string,
  session: { code: string; owner: string },
  size: number,
): Promise<Response> {
  return call("POST", routes.files(session.code), {
    ticket: session.owner,
    headers: { "cf-connecting-ip": ip },
    json: {
      fileId: toHex(randomBytes(16)),
      chunkSize: CHUNK_SIZE,
      chunks: chunkCount(size, CHUNK_SIZE),
      size,
      meta: toBase64Url(randomBytes(285)),
    },
  });
}

async function totalToday(): Promise<number> {
  const row = await env.DB.prepare("SELECT bytes FROM free_uploads WHERE day = ? AND scope = '*'")
    .bind(utcDay(Date.now()))
    .first<{ bytes: number }>();
  return row?.bytes ?? 0;
}

describe("the free daily allowance", () => {
  it("stops a network once it has sent its share for the day", async () => {
    await setSetting(PER_NETWORK, counted(100_000) * 2);
    const session = await createSession();
    const home = "203.0.113.10";
    expect((await declareFrom(home, session, 100_000)).status).toBe(201);
    expect((await declareFrom(home, session, 100_000)).status).toBe(201);

    const third = await declareFrom(home, session, 100_000);
    expect(third.status).toBe(429);
    expect(await errorCode(third)).toBe("LIMIT_FREE_NETWORK");
    expect((await declareFrom("203.0.113.11", session, 100_000)).status).toBe(201);
  });

  it("counts a refused file as nothing", async () => {
    await setSetting(PER_NETWORK, counted(200_000) + counted(40_000));
    const session = await createSession();
    const ip = "203.0.113.20";
    expect((await declareFrom(ip, session, 200_000)).status).toBe(201);
    expect((await declareFrom(ip, session, 100_000)).status).toBe(429);
    expect((await declareFrom(ip, session, 40_000)).status).toBe(201);
  });

  it("stops every free session once all of them have used the day's total", async () => {
    await setSetting(TOTAL, (await totalToday()) + counted(100_000) + counted(50_000));
    const one = await createSession();
    const two = await createSession();
    expect((await declareFrom("203.0.113.30", one, 100_000)).status).toBe(201);

    const refused = await declareFrom("203.0.113.31", two, 100_000);
    expect(refused.status).toBe(429);
    expect(await errorCode(refused)).toBe("LIMIT_FREE_DAILY");
    expect((await declareFrom("203.0.113.31", two, 50_000)).status).toBe(201);
  });

  it("is published in the configuration", async () => {
    await setSetting(TOTAL, 5 * 1024 ** 4);
    await setSetting(PER_NETWORK, 7 * 1024 ** 3);
    const config = await dataOf<ConfigResponse>(await call("GET", routes.config()));
    expect(config.freeDaily).toEqual({ totalBytes: 5 * 1024 ** 4, networkBytes: 7 * 1024 ** 3 });
  });

  it("forgets past days in the daily sweep, and keeps today", async () => {
    const today = utcDay(Date.now());
    await env.DB.prepare("INSERT INTO free_uploads (day, scope, bytes) VALUES (?, 'old', 1)")
      .bind(today - 3)
      .run();
    await declareFrom("203.0.113.40", await createSession(), 10_000);

    await jobs.scheduled(createScheduledController({ cron: CRON.retention }), env);

    const days = await env.DB.prepare("SELECT DISTINCT day FROM free_uploads ORDER BY day").all<{
      day: number;
    }>();
    expect(days.results.map((row) => row.day)).toEqual([today]);
  });
});
