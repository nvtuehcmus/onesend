import type { FileEntry } from "@onesend/shared/contract";
import type { Bytes } from "@onesend/shared/protocol";
import {
  deriveThumbKey,
  fromHex,
  generateFileId,
  generateSessionKeyBytes,
  importSessionKey,
  openThumb,
  sealThumb,
  toHex,
} from "@onesend/shared/protocol";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { SessionHandle } from "../../../../transfer";
import { ApiError, TransferError } from "../../../../transfer";
import { Thumbs } from "../thumbs";

const JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3);
const OTHER_JPEG = Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, 9);
const GRANT = "grant";

function entryOf(id: string, thumb: boolean): FileEntry {
  return {
    id,
    chunkSize: 1024,
    chunks: 1,
    committed: 1,
    storedBytes: 1,
    state: "complete",
    meta: "",
    mine: false,
    createdAt: 0,
    thumb,
  };
}

/** A session on a server that stores thumbnails, and a page that shows it. */
async function setUp() {
  const handle: SessionHandle = {
    code: "12345678",
    ticket: "ticket",
    role: "member",
    kind: "open",
    sessionKey: await importSessionKey(generateSessionKeyBytes()),
    linkSecret: null,
    expiresAt: Date.now() + 3_600_000,
  };
  const stored = new Map<string, Bytes>();
  /** What a page shows, by address. */
  const shown = new Map<string, Bytes>();
  const tools = {
    api: {
      putThumb: vi.fn((_code: string, fileId: string, _grant: string, sealed: Bytes) => {
        stored.set(fileId, sealed);
        return Promise.resolve();
      }),
      getThumb: vi.fn((_code: string, _ticket: string, fileId: string, _signal?: AbortSignal) => {
        const sealed = stored.get(fileId);
        if (!sealed) return Promise.reject<Bytes>(new ApiError(404, "NOT_FOUND"));
        return Promise.resolve(sealed);
      }),
    },
    make: vi.fn((_file: File) => Promise.resolve<Bytes | null>(JPEG)),
    show: vi.fn((jpeg: Bytes) => {
      const url = URL.createObjectURL(new Blob([jpeg]));
      shown.set(url, jpeg);
      return Promise.resolve<string | null>(url);
    }),
  };
  const thumbs = new Thumbs(handle, tools);
  /** Stores a thumbnail as the device that sends the file does. */
  const store = async (fileId: string, jpeg: Bytes) => {
    const id = fromHex(fileId);
    stored.set(fileId, await sealThumb(await deriveThumbKey(handle.sessionKey, id), id, jpeg));
  };
  /** The picture the page shows of a file; undefined when none. */
  const pictureOf = (fileId: string) => shown.get(thumbs.getSnapshot().get(fileId) ?? "");
  return { handle, stored, tools, thumbs, store, pictureOf };
}

const newId = () => toHex(generateFileId());
const photo = () => new File(["bytes"], "bien.jpg");

/** Lets everything that can go on do so. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

let revoked: string[] = [];

beforeEach(() => {
  revoked = [];
  const revoke = URL.revokeObjectURL.bind(URL);
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
    revoked.push(url);
    revoke(url);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the pictures of files this page sends", () => {
  it("shows one at once and stores it sealed, under the upload's grant", async () => {
    const { handle, stored, tools, thumbs, pictureOf } = await setUp();
    const fileId = newId();
    thumbs.send(photo(), fileId, GRANT);
    await vi.waitFor(() => expect(stored.has(fileId)).toBe(true));
    expect(pictureOf(fileId)).toEqual(JPEG);
    expect(tools.api.putThumb).toHaveBeenCalledWith(handle.code, fileId, GRANT, stored.get(fileId));
    const id = fromHex(fileId);
    const key = await deriveThumbKey(handle.sessionKey, id);
    expect(await openThumb(key, id, stored.get(fileId)!)).toEqual(JPEG);
  });

  it("does nothing for a file no picture can be made of", async () => {
    const { tools, thumbs } = await setUp();
    tools.make.mockResolvedValue(null);
    thumbs.send(photo(), newId(), GRANT);
    await settled();
    expect(thumbs.getSnapshot().size).toBe(0);
    expect(tools.api.putThumb).not.toHaveBeenCalled();
  });

  it("makes each one once, and again only if it could not be stored", async () => {
    const { stored, tools, thumbs } = await setUp();
    const fileId = newId();
    tools.api.putThumb.mockRejectedValueOnce(new TransferError("network", "offline"));
    thumbs.send(photo(), fileId, GRANT);
    thumbs.send(photo(), fileId, GRANT);
    await settled();
    expect(tools.make).toHaveBeenCalledTimes(1);
    expect(stored.size).toBe(0);
    // The upload goes on.
    thumbs.send(photo(), fileId, GRANT);
    await vi.waitFor(() => expect(stored.has(fileId)).toBe(true));
    thumbs.send(photo(), fileId, GRANT);
    await settled();
    expect(tools.make).toHaveBeenCalledTimes(2);
    expect(tools.api.putThumb).toHaveBeenCalledTimes(2);
  });

  it("shows but does not store one the server already has", async () => {
    const { tools, thumbs, pictureOf } = await setUp();
    const fileId = newId();
    thumbs.seeFiles([entryOf(fileId, true)]);
    thumbs.send(photo(), fileId, GRANT);
    await settled();
    expect(pictureOf(fileId)).toEqual(JPEG);
    expect(tools.api.putThumb).not.toHaveBeenCalled();
  });

  it("keeps the picture of a file that is not listed yet", async () => {
    const { thumbs, pictureOf } = await setUp();
    const fileId = newId();
    thumbs.send(photo(), fileId, GRANT);
    await vi.waitFor(() => expect(pictureOf(fileId)).toBeDefined());
    thumbs.seeFiles([entryOf(newId(), false)]);
    expect(pictureOf(fileId)).toEqual(JPEG);
  });
});

describe("the pictures of other files", () => {
  it("are fetched when the list comes to them, once", async () => {
    const { tools, thumbs, store, pictureOf } = await setUp();
    const fileId = newId();
    await store(fileId, OTHER_JPEG);
    thumbs.seeFiles([entryOf(fileId, true)]);
    await settled();
    expect(tools.api.getThumb).not.toHaveBeenCalled();
    thumbs.near(fileId);
    thumbs.near(fileId);
    await vi.waitFor(() => expect(pictureOf(fileId)).toEqual(OTHER_JPEG));
    thumbs.near(fileId);
    await settled();
    expect(tools.api.getThumb).toHaveBeenCalledTimes(1);
  });

  it("are fetched a few at a time", async () => {
    const { tools, thumbs, store } = await setUp();
    const ids = Array.from({ length: 10 }, newId);
    for (const id of ids) await store(id, JPEG);
    let running = 0;
    let most = 0;
    const fetch = tools.api.getThumb.getMockImplementation()!;
    tools.api.getThumb.mockImplementation(async (...args) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return fetch(...args);
    });
    for (const id of ids) thumbs.near(id);
    await vi.waitFor(() => expect(thumbs.getSnapshot().size).toBe(10));
    expect(most).toBe(4);
  });

  it("are asked for again only when the list comes to them again", async () => {
    const { tools, thumbs, store, pictureOf } = await setUp();
    const fileId = newId();
    thumbs.near(fileId);
    await settled();
    expect(tools.api.getThumb).toHaveBeenCalledTimes(1);
    expect(pictureOf(fileId)).toBeUndefined();
    await store(fileId, JPEG);
    await settled();
    expect(tools.api.getThumb).toHaveBeenCalledTimes(1);
    thumbs.near(fileId);
    await vi.waitFor(() => expect(pictureOf(fileId)).toEqual(JPEG));
  });

  it("are not shown when they are another file's, or not a picture", async () => {
    const { stored, tools, thumbs, store } = await setUp();
    const [one, two, three] = [newId(), newId(), newId()];
    await store(one, JPEG);
    stored.set(two, stored.get(one)!);
    thumbs.near(two);
    await settled();
    expect(tools.show).not.toHaveBeenCalled();
    // One that turns out larger than a thumbnail may be.
    tools.show.mockResolvedValueOnce(null);
    await store(three, JPEG);
    thumbs.near(three);
    await settled();
    expect(tools.show).toHaveBeenCalledTimes(1);
    expect(thumbs.getSnapshot().size).toBe(0);
  });

  it("are let go of with their file", async () => {
    const { thumbs, store } = await setUp();
    const [gone, kept] = [newId(), newId()];
    await store(gone, JPEG);
    await store(kept, JPEG);
    thumbs.seeFiles([entryOf(gone, true), entryOf(kept, true)]);
    thumbs.near(gone);
    thumbs.near(kept);
    await vi.waitFor(() => expect(thumbs.getSnapshot().size).toBe(2));
    const url = thumbs.getSnapshot().get(gone);
    const told = vi.fn();
    thumbs.subscribe(told);
    thumbs.seeFiles([entryOf(kept, true)]);
    expect([...thumbs.getSnapshot().keys()]).toEqual([kept]);
    expect(revoked).toEqual([url]);
    expect(told).toHaveBeenCalledTimes(1);
    thumbs.seeFiles([entryOf(kept, true)]);
    expect(told).toHaveBeenCalledTimes(1);
  });
});

describe("leaving the session", () => {
  it("lets go of every picture, of those on their way too", async () => {
    const { tools, thumbs, store } = await setUp();
    const [here, coming] = [newId(), newId()];
    await store(here, JPEG);
    thumbs.near(here);
    await vi.waitFor(() => expect(thumbs.getSnapshot().size).toBe(1));
    const url = thumbs.getSnapshot().get(here);

    let made: (jpeg: Bytes) => void = () => undefined;
    tools.make.mockReturnValueOnce(
      new Promise((resolve) => {
        made = resolve;
      }),
    );
    thumbs.send(photo(), coming, GRANT);
    thumbs.close();
    made(JPEG);
    await settled();
    expect(thumbs.getSnapshot().size).toBe(0);
    expect(revoked).toEqual([url]);
    expect(tools.api.putThumb).not.toHaveBeenCalled();
  });

  it("stops what is being fetched, and can be come back to", async () => {
    const { tools, thumbs, store, pictureOf } = await setUp();
    const ids = Array.from({ length: 6 }, newId);
    for (const id of ids) await store(id, JPEG);
    const fetch = tools.api.getThumb.getMockImplementation()!;
    tools.api.getThumb.mockImplementation(
      (_code, _ticket, _fileId, signal) =>
        new Promise<Bytes>((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new TransferError("aborted", "left")));
        }),
    );
    for (const id of ids) thumbs.near(id);
    thumbs.close();
    await settled();
    expect(tools.api.getThumb).toHaveBeenCalledTimes(4);

    tools.api.getThumb.mockImplementation(fetch);
    for (const id of ids) thumbs.near(id);
    await vi.waitFor(() => expect(thumbs.getSnapshot().size).toBe(6));
    expect(pictureOf(ids[0]!)).toEqual(JPEG);
  });
});
