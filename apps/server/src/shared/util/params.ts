import { ApiErrorCode, FileId, NOTE_COVERS_HEADER, SessionCode } from "@onesend/shared/contract";
import type { Context } from "hono";

import type { AppEnv } from "../../env";
import { fail } from "../error";

/**
 * What a route reads from its path and headers, each checked against the
 * contract before a service sees it.
 */

type AppContext = Context<AppEnv>;

/** The `:code` of the path, checked to be a session code. */
export function sessionCode(c: AppContext): string {
  const parsed = SessionCode.safeParse(c.req.param("code"));
  if (!parsed.success) fail(ApiErrorCode.badRequest);
  return parsed.data;
}

/** The `:fileId` of the path, checked to be a file id. */
export function fileId(c: AppContext): string {
  const parsed = FileId.safeParse(c.req.param("fileId"));
  if (!parsed.success) fail(ApiErrorCode.badRequest);
  return parsed.data;
}

/** The `:index` of the path: a chunk index, a whole number without leading zeros. */
export function chunkIndex(c: AppContext): number {
  const text = c.req.param("index") ?? "";
  if (!/^(0|[1-9][0-9]{0,9})$/.test(text)) fail(ApiErrorCode.badRequest);
  return Number(text);
}

/** The last note entry a snapshot merges, from its header. */
export function covers(c: AppContext): number {
  const text = c.req.header(NOTE_COVERS_HEADER) ?? "";
  if (!/^[1-9][0-9]{0,14}$/.test(text)) fail(ApiErrorCode.badRequest);
  return Number(text);
}

/** The token of an `Authorization: Bearer …` header, or null when there is none. */
export function bearerToken(c: AppContext): string | null {
  const header = c.req.header("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  return header.slice(7);
}
