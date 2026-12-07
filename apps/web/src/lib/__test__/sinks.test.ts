import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { registerDownloadWorker } from "../sinks";

const update = vi.fn(() => Promise.resolve());

/** A browser that runs a download worker, of some version, or none yet. */
function browserWith(active: object | null) {
  const register = vi.fn(() => Promise.resolve({ active, update }));
  const getRegistrations = () => Promise.resolve([]);
  vi.stubGlobal("navigator", { serviceWorker: { getRegistrations, register } });
  return register;
}

beforeEach(() => {
  update.mockClear();
  vi.stubEnv("DEV", false);
  vi.stubGlobal("__DOWNLOAD_PATH__", "/dl/");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("the download worker", () => {
  it("is replaced by a newer one when the app starts", async () => {
    const register = browserWith({});
    await registerDownloadWorker();
    expect(register).toHaveBeenCalledWith("/sw.js", { scope: "/dl/" });
    expect(update).toHaveBeenCalledOnce();
  });

  it("is fetched once where there is none", async () => {
    const register = browserWith(null);
    await registerDownloadWorker();
    expect(register).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();
  });
});
