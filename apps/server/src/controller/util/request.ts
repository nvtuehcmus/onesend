import { ApiErrorCode } from "@onesend/shared/contract";
import type { Context } from "hono";
import type { z } from "zod";

import { fail } from "../../shared/error";

/**
 * Reading what a request brings: every body is read here, capped, and checked
 * against the contract before a service sees it.
 */

/** JSON bodies are small records; anything larger is refused before it is parsed. */
const MAX_JSON_BYTES = 32 * 1024;

async function readCapped(body: ReadableStream, limit: number): Promise<Uint8Array> {
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const result = await reader.read();
    if (result.done) break;
    const value = result.value as Uint8Array;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      fail(ApiErrorCode.payloadTooLarge);
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Reads a binary request body of at most `limit` bytes. */
export async function readBytes(c: Context, limit: number): Promise<Uint8Array> {
  const body = c.req.raw.body;
  if (!body) fail(ApiErrorCode.invalidBody);
  return readCapped(body, limit);
}

/**
 * Reads and validates a JSON request body against a contract schema.
 *
 * The body must be declared as JSON. A page of another site can make a
 * visitor's browser send a plain-text or form body without asking first, but
 * a JSON one only after a CORS preflight, which this API never grants.
 */
export async function readJson<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  if (!/^application\/json\s*(?:;|$)/i.test(c.req.header("content-type") ?? "")) {
    fail(ApiErrorCode.invalidBody);
  }
  const body = c.req.raw.body;
  if (!body) fail(ApiErrorCode.invalidBody);
  const bytes = await readCapped(body, MAX_JSON_BYTES);
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes));
  } catch {
    fail(ApiErrorCode.invalidBody);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) fail(ApiErrorCode.validationFailed);
  return parsed.data;
}
