import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { app } from "../../src/bootstrap/app";
import { ApiErrorCode, routes } from "../../src/shared/contract";

const DETAIL = "settings table is locked by job 7f3a";

const failingDb = {
  prepare: () => {
    throw new Error(DETAIL);
  },
} as unknown as D1Database;

const broken: Env = { ...env, DB: failingDb };

const context = {
  waitUntil: () => {},
  passThroughOnException: () => {},
  props: {},
} as unknown as ExecutionContext;

interface Failure {
  success: boolean;
  error: Record<string, unknown>;
  meta: { requestId: string };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("an error no route expected", () => {
  it("answers 500 INTERNAL_ERROR with the request's id, and only the log has the detail", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((line: string) => {
      lines.push(line);
    });

    const response = await app.fetch(
      new Request(`https://onesend.test${routes.config()}`),
      broken,
      context,
    );
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    const text = await response.text();
    expect(text).not.toContain(DETAIL);
    const body = JSON.parse(text) as Failure;
    expect(body.success).toBe(false);
    expect(body.error).toEqual({ code: ApiErrorCode.internal, message: "Internal Server Error" });
    expect(response.headers.get("x-request-id")).toBe(body.meta.requestId);

    const failed = lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry.event === "request.failed");
    expect(failed).toEqual([
      expect.objectContaining({
        level: "error",
        requestId: body.meta.requestId,
        method: "GET",
        route: routes.config(),
        code: ApiErrorCode.internal,
        error: DETAIL,
      }),
    ]);
  });
});
