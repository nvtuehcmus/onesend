/**
 * The purge queue in the tests: what waits in its ledger, and the jobs
 * Worker's consumer run by hand, the way the platform would run it.
 */
import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect } from "vitest";

import jobs from "../src/jobs";
import type { PurgeJob } from "../src/service/purge.types";
import { PURGE_QUEUE } from "../src/service/purge.types";

/** The deletions waiting in the purge queue's ledger, oldest first. */
export async function waitingPurges(): Promise<{ key: string; job: PurgeJob }[]> {
  const { results } = await env.DB.prepare(
    "SELECT key, job FROM purge_jobs ORDER BY queued_at, key",
  ).all<{ key: string; job: string }>();
  return results.map((row) => ({ key: row.key, job: JSON.parse(row.job) as PurgeJob }));
}

/** Hands messages to the queue consumer, as the platform would, and returns what it acked or retried. */
export async function deliver(queue: string, bodies: unknown[]) {
  const batch = createMessageBatch(
    queue,
    bodies.map((body, index) => ({ id: `m${index}`, timestamp: Date.now(), attempts: 1, body })),
  );
  // The consumer uses no execution context; the result helper still needs one.
  const ctx = createExecutionContext();
  await jobs.queue(batch, env);
  return getQueueResult(batch, ctx);
}

/**
 * Runs the waiting deletions through the consumer, round after round, until
 * none is left or a round leaves the same ones waiting: a session's deletion
 * waits for its settle time. Returns the keys still waiting.
 */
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
