import { GRANT_HEADER, MAX_FILES_PER_DELETE, routes } from "@onesend/shared/contract";
import { MAX_SEALED_THUMB_BYTES } from "@onesend/shared/protocol";
import { describe, expect, it } from "vitest";

import { ApiClient } from "../api";
import { ApiError } from "../errors";

const fileId = (index: number) => index.toString(16).padStart(32, "0");

const meta = { requestId: "test-request", timestamp: "2026-12-04T00:00:00.000Z" };

/** What the server answers on success: the StepX envelope. */
const succeeded = (data: unknown = {}) => Response.json({ success: true, data, meta });

/** What the server answers on a refusal. */
const refusedWith = (code: string, status: number) =>
  Response.json(
    { success: false, error: { code, message: "refused in a test" }, meta },
    { status },
  );

/** An API client whose requests are recorded and answered by `answer`. */
function recorded(answer: (call: number) => Response = () => succeeded()) {
  const requests: { method: string; url: string; body: unknown }[] = [];
  const client = new ApiClient({
    fetch: (input, init) => {
      let url: string;
      if (typeof input === "string") url = input;
      else if (input instanceof URL) url = input.href;
      else url = input.url;
      let body: unknown = null;
      if (typeof init?.body === "string") body = JSON.parse(init.body) as unknown;
      requests.push({
        method: init?.method ?? "GET",
        url,
        body,
      });
      return Promise.resolve(answer(requests.length));
    },
  });
  return { client, requests };
}

describe("deleting several files", () => {
  it("sends them in as few requests as the limit per request allows", async () => {
    const { client, requests } = recorded();
    const ids = Array.from({ length: MAX_FILES_PER_DELETE * 2 + 1 }, (_, index) => fileId(index));
    await client.deleteFiles("12345678", "ticket", ids);

    expect(requests.map((request) => [request.method, request.url])).toEqual(
      Array.from({ length: 3 }, () => ["POST", routes.deleteFiles("12345678")]),
    );
    const sent = requests.flatMap((request) => (request.body as { fileIds: string[] }).fileIds);
    expect(sent).toEqual(ids);
    expect((requests[2]!.body as { fileIds: string[] }).fileIds).toHaveLength(1);
  });

  it("stops at a refusal", async () => {
    const { client, requests } = recorded((call) => {
      if (call === 1) return succeeded();
      return refusedWith("RATE_LIMITED", 429);
    });
    const ids = Array.from({ length: MAX_FILES_PER_DELETE * 3 }, (_, index) => fileId(index));
    const refused = await client
      .deleteFiles("12345678", "ticket", ids)
      .catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(ApiError);
    expect(refused).toMatchObject({ code: "RATE_LIMITED" });
    expect(requests).toHaveLength(2);
  });
});

describe("thumbnails", () => {
  const CODE = "12345678";

  it("stores one under the grant of its file's upload", async () => {
    const calls: { url: unknown; init: RequestInit | undefined }[] = [];
    const client = new ApiClient({
      fetch: (url, init) => {
        calls.push({ url, init });
        return Promise.resolve(succeeded());
      },
    });
    const sealed = Uint8Array.of(1, 2, 3);
    await client.putThumb(CODE, fileId(7), "grant-1", sealed);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(routes.thumb(CODE, fileId(7)));
    expect(calls[0]!.init).toMatchObject({
      method: "PUT",
      body: sealed,
      headers: { [GRANT_HEADER]: "grant-1", "content-type": "application/octet-stream" },
    });
  });

  it("reads one, and no more than one can be", async () => {
    const sealed = new Uint8Array(MAX_SEALED_THUMB_BYTES).fill(5);
    const small = recorded(() => new Response(sealed)).client;
    await expect(small.getThumb(CODE, "ticket", fileId(7))).resolves.toEqual(sealed);

    const large = recorded(() => new Response(new Uint8Array(MAX_SEALED_THUMB_BYTES + 1))).client;
    await expect(large.getThumb(CODE, "ticket", fileId(7))).rejects.toMatchObject({
      code: "bad_response",
    });
  });
});

describe("reading answers", () => {
  it("takes the data out of the envelope, and refuses an answer without one", async () => {
    const grant = { grant: "grant-1", grantExpiresAt: 1_764_547_200_000 };
    const fileIdHex = fileId(7);

    const enveloped = recorded(() => succeeded(grant)).client;
    await expect(enveloped.refreshGrant("12345678", "ticket", fileIdHex)).resolves.toEqual(grant);

    // The shape before the envelope: no longer accepted.
    const bare = recorded(() => Response.json(grant)).client;
    await expect(bare.refreshGrant("12345678", "ticket", fileIdHex)).rejects.toMatchObject({
      code: "bad_response",
    });

    const refusing = recorded(() => refusedWith("TICKET_INVALID", 401)).client;
    const refusal = await refusing
      .refreshGrant("12345678", "ticket", fileIdHex)
      .catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ApiError);
    expect(refusal).toMatchObject({ status: 401, code: "TICKET_INVALID" });
  });

  it("keeps how long a refusal says to wait", async () => {
    const blocked = recorded(() =>
      Response.json(
        {
          success: false,
          error: { code: "ENTRY_BLOCKED", message: "refused in a test", retryAfter: 3_540 },
          meta,
        },
        { status: 429 },
      ),
    ).client;
    const refusal = await blocked.join("12345678", null).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(ApiError);
    expect(refusal).toMatchObject({ status: 429, code: "ENTRY_BLOCKED", retryAfter: 3_540 });

    const silent = recorded(() => refusedWith("RATE_LIMITED", 429)).client;
    const other = await silent.join("12345678", null).catch((error: unknown) => error);
    expect(other).toMatchObject({ code: "RATE_LIMITED", retryAfter: null });
  });
});
