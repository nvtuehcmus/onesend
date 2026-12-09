import type { Context } from "hono";
import type { z } from "zod";

import { ApiErrorCode } from "../contract";
import { fail } from "../error";
import { join } from "../protocol";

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
  return join(parts);
}

export async function readBytes(c: Context, limit: number): Promise<Uint8Array> {
  const body = c.req.raw.body;
  if (!body) fail(ApiErrorCode.invalidBody);
  return readCapped(body, limit);
}

export async function readText(c: Context): Promise<string> {
  return new TextDecoder().decode(await readBytes(c, MAX_JSON_BYTES));
}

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
