import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect } from "vitest";

import jobs from "../src/jobs";
import type { PurgeJob } from "../src/features/retention/purge.service";
import { PURGE_QUEUE } from "../src/features/retention/purge.service";

export async function waitingPurges(): Promise<{ key: string; job: PurgeJob }[]> {
  const { results } = await env.DB.prepare(
    "SELECT key, job FROM purge_jobs ORDER BY queued_at, key",
  ).all<{ key: string; job: string }>();
  return results.map((row) => ({ key: row.key, job: JSON.parse(row.job) as PurgeJob }));
}

export async function deliver(queue: string, bodies: unknown[]) {
  const batch = createMessageBatch(
    queue,
    bodies.map((body, index) => ({ id: `m${index}`, timestamp: Date.now(), attempts: 1, body })),
  );
  const ctx = createExecutionContext();
  await jobs.queue(batch, env);
  return getQueueResult(batch, ctx);
}

export async function drainPurges(): Promise<string[]> {
  let waiting = await waitingPurges();
  for (let round = 0; round < 20 && waiting.length > 0; round++) {
    const result = await deliver(
      PURGE_QUEUE,
      waiting.map((row) => row.job),
    );
    expect(result.retryMessages).toEqual([]);
    const next = await waitingPurges();
    const unchanged =
      next.length === waiting.length && next.every((row, index) => row.key === waiting[index]?.key);
    waiting = next;
    if (unchanged) break;
  }
  return waiting.map((row) => row.key);
}
