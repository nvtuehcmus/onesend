import type { Context } from "hono";

import type { AppEnv } from "../../config/env";
import { ApiErrorCode, FileId, NOTE_COVERS_HEADER, SessionCode } from "../contract";
import { fail } from "../error";

type AppContext = Context<AppEnv>;

export function sessionCode(c: AppContext): string {
  const parsed = SessionCode.safeParse(c.req.param("code"));
  if (!parsed.success) fail(ApiErrorCode.badRequest);
  return parsed.data;
}

export function fileId(c: AppContext): string {
  const parsed = FileId.safeParse(c.req.param("fileId"));
  if (!parsed.success) fail(ApiErrorCode.badRequest);
  return parsed.data;
}

export function chunkIndex(c: AppContext): number {
  const text = c.req.param("index") ?? "";
  if (!/^(0|[1-9][0-9]{0,9})$/.test(text)) fail(ApiErrorCode.badRequest);
  return Number(text);
}

export function covers(c: AppContext): number {
  const text = c.req.header(NOTE_COVERS_HEADER) ?? "";
  if (!/^[1-9][0-9]{0,14}$/.test(text)) fail(ApiErrorCode.badRequest);
  return Number(text);
}

export function bearerToken(c: AppContext): string | null {
  const header = c.req.header("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  return header.slice(7);
}
