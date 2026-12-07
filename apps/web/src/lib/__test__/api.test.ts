import { afterEach, describe, expect, it, vi } from "vitest";

import { xhrUploader } from "../api";

/** Just enough of XMLHttpRequest to drive the uploader. */
class FakeRequest {
  static made: FakeRequest[] = [];
  readonly upload: { onprogress: ((event: { loaded: number }) => void) | null } = {
    onprogress: null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  onabort: (() => void) | null = null;
  onloadend: (() => void) | null = null;
  status = 0;
  responseText = "";
  aborted = 0;

  constructor() {
    FakeRequest.made.push(this);
  }
  open(): void {}
  setRequestHeader(): void {}
  send(): void {}
  abort(): void {
    this.aborted += 1;
    this.onabort?.();
    this.onloadend?.();
  }
  /** The server answers. */
  answer(status: number): void {
    this.status = status;
    this.onload?.();
    this.onloadend?.();
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeRequest.made = [];
});

const send = (signal: AbortSignal) =>
  xhrUploader("/chunk", {}, new Uint8Array(8), { signal, onProgress: () => undefined });

describe("uploading a chunk", () => {
  it("lets go of the upload's signal once the request ends", async () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const upload = new AbortController();
    const removed = vi.spyOn(upload.signal, "removeEventListener");

    const first = send(upload.signal);
    FakeRequest.made[0]!.answer(204);
    await expect(first).resolves.toMatchObject({ status: 204 });
    expect(removed).toHaveBeenCalledWith("abort", expect.any(Function));

    // A later cancellation reaches only the request still under way: the
    // finished one is no longer held by the signal.
    const second = send(upload.signal);
    upload.abort();
    await expect(second).rejects.toMatchObject({ code: "aborted" });
    expect(FakeRequest.made.map((request) => request.aborted)).toEqual([0, 1]);
  });
});
