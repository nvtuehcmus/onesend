import { existsSync, utimesSync } from "node:fs";

import type { Browser, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { createSession, download, makeFile, newDevice, sha256 } from "./helpers";

const MiB = 1024 * 1024;
/** Five chunks of 8 MiB. */
const SIZE = 40 * MiB;
const CHUNK_PUT = /\/api\/sessions\/\d+\/files\/[0-9a-f]+\/chunks\/(\d+)$/;
/** The same last modified time for every file here, in whole seconds. */
const MODIFIED = new Date("2026-11-20T08:00:00Z");

/** The finished transfers of a page. */
function done(page: Page) {
  return page.locator('[data-testid="transfer"][data-state="done"]');
}

function chunkIndex(url: string): number {
  return Number(CHUNK_PUT.exec(new URL(url).pathname)?.[1] ?? -1);
}

/**
 * Lets the first two chunks of every upload through and fails the others,
 * until `release` is called: a reload meanwhile finds the upload half-sent.
 * `stored` is the set of chunks the server took.
 */
async function letTwoChunksThrough(page: Page) {
  let holding = true;
  const stored = new Set<number>();
  await page.route(CHUNK_PUT, async (route) => {
    const index = chunkIndex(route.request().url());
    if (holding && index >= 2) {
      await route.abort("failed");
      return;
    }
    const response = await route.fetch();
    if (response.ok()) stored.add(index);
    await route.fulfill({ response });
  });
  return {
    stored,
    release: () => {
      holding = false;
    },
  };
}

/** The chunk indexes a page sends from now on. */
function watchChunks(page: Page): number[] {
  const sent: number[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && CHUNK_PUT.test(new URL(request.url()).pathname)) {
      sent.push(chunkIndex(request.url()));
    }
  });
  return sent;
}

/** A file of `SIZE` random bytes, last modified at `MODIFIED`. */
function fileOnDisk(name: string): string {
  const file = makeFile(name, SIZE, "random");
  utimesSync(file, MODIFIED, MODIFIED);
  return file;
}

test.describe("an upload cut short by a reload", () => {
  test("goes on once the same file is chosen again, sending only what is missing", async ({
    browser,
  }) => {
    const sender = await newDevice(browser);
    const { link } = await createSession(sender.page, { text: "Phim cưới" });
    const film = fileOnDisk("film.bin");

    const gate = await letTwoChunksThrough(sender.page);
    await sender.page.getByTestId("file-input").setInputFiles(film);
    await expect.poll(() => gate.stored.size, { timeout: 60_000 }).toBe(2);

    await sender.page.reload();
    const row = sender.page.getByTestId("file-row").filter({ hasText: "film.bin" });
    await expect(row).toContainText("Partly uploaded · 40%");
    await expect(row).toContainText("The page was reloaded. Choose this same file again");
    await expect(row.getByRole("button", { name: "Download" })).toHaveCount(0);

    gate.release();
    const sent = watchChunks(sender.page);
    await row.getByTestId("pick-again-input").setInputFiles(film);
    await expect(done(sender.page)).toHaveCount(1, { timeout: 90_000 });
    await expect(row).not.toContainText("Partly uploaded");
    // The two chunks the server held were not sent again.
    expect([...new Set(sent)].sort()).toEqual([2, 3, 4]);

    const receiver = await newDevice(browser);
    await receiver.page.goto(link);
    const got = await download(receiver.page, "film.bin", "film-received.bin");
    expect(sha256(got)).toBe(sha256(film));

    await sender.context.close();
    await receiver.context.close();
  });

  test("refuses another file of the same size and time, and sends nothing", async ({ browser }) => {
    const sender = await newDevice(browser);
    await createSession(sender.page, { text: "Phim cưới" });
    const film = fileOnDisk("film-2.bin");
    const other = fileOnDisk("film-2-other.bin");

    const gate = await letTwoChunksThrough(sender.page);
    await sender.page.getByTestId("file-input").setInputFiles(film);
    await expect.poll(() => gate.stored.size, { timeout: 60_000 }).toBe(2);

    await sender.page.reload();
    const row = sender.page.getByTestId("file-row").filter({ hasText: "film-2.bin" });
    await expect(row).toContainText("Partly uploaded");

    gate.release();
    const sent = watchChunks(sender.page);
    await row.getByTestId("pick-again-input").setInputFiles(other);
    await expect(row.getByTestId("half-sent-error")).toHaveText(
      "This is not the file that was being uploaded. Choose that same file.",
    );
    await expect(row).toContainText("Partly uploaded · 40%");
    expect(sent).toEqual([]);
    await expect(sender.page.getByTestId("transfer")).toHaveCount(0);

    // The right file still finishes it.
    await row.getByTestId("pick-again-input").setInputFiles(film);
    await expect(done(sender.page)).toHaveCount(1, { timeout: 90_000 });
    expect([...new Set(sent)].sort()).toEqual([2, 3, 4]);
    await sender.context.close();
  });
});

/** Google Chrome where it installs by default. */
function chromeInstalled(): boolean {
  const paths: Partial<Record<NodeJS.Platform, string>> = {
    darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    linux: "/opt/google/chrome/chrome",
    win32: `${process.env.PROGRAMFILES ?? "C:\\Program Files"}\\Google\\Chrome\\Application\\chrome.exe`,
  };
  const path = paths[process.platform];
  return path !== undefined && existsSync(path);
}

/**
 * What the browser answers when the page asks to read a kept file again:
 * still allowed, as after a reload in the same tab; asked and given; asked
 * and refused.
 */
type Permission = "kept" | "given" | "refused";

/**
 * A device whose file picker hands out a file of the origin's private file
 * system, as Chrome's picker hands out a handle to the file picked, and
 * counts the times it is opened (`picks`) and the times the browser asks the
 * person for permission (`asked`). The file is written, and its SHA-256
 * returned, inside the page.
 */
async function deviceWithPicker(
  browser: Browser,
  permission: Permission,
  baseURL: string | undefined,
) {
  const device = await newDevice(browser, { baseURL });
  await device.context.addInitScript((answer) => {
    const counts = window as unknown as { picks: number; asked: number };
    counts.picks = 0;
    counts.asked = 0;
    Object.assign(window, {
      showOpenFilePicker: async () => {
        counts.picks += 1;
        const root = await navigator.storage.getDirectory();
        return [await root.getFileHandle("picked.bin")];
      },
    });
    if (answer !== "kept") {
      const prototype = FileSystemHandle.prototype as unknown as Record<string, unknown>;
      prototype.queryPermission = () => Promise.resolve("prompt");
      prototype.requestPermission = () => {
        counts.asked += 1;
        if (answer === "given") return Promise.resolve("granted");
        return Promise.resolve("denied");
      };
    }
  }, permission);
  return device;
}

function counted(page: Page, what: "picks" | "asked"): Promise<number> {
  return page.evaluate((name) => (window as unknown as Record<string, number>)[name] ?? 0, what);
}

/**
 * Google Chrome itself, for what the page does only in Chrome and Edge: it
 * keeps no file handle in the Chromium Playwright brings, which crashes
 * reading one back.
 */
const inChrome = test.extend<object, { chrome: Browser }>({
  chrome: [
    async ({ playwright }, use) => {
      const chrome = await playwright.chromium.launch({ channel: "chrome" });
      await use(chrome);
      await chrome.close();
    },
    { scope: "worker" },
  ],
});

inChrome.describe("an upload whose file Chrome keeps a handle to, cut short by a reload", () => {
  inChrome.skip(({ browserName }) => browserName !== "chromium", "once, with the Chromium project");
  inChrome.skip(!chromeInstalled(), "Google Chrome is not installed");

  async function writePicked(page: Page): Promise<string> {
    return page.evaluate(async (size) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle("picked.bin", { create: true });
      const writable = await handle.createWritable();
      const piece = new Uint8Array(1024 * 1024);
      for (let written = 0; written < size; written += piece.length) {
        for (let offset = 0; offset < piece.length; offset += 65_536) {
          crypto.getRandomValues(piece.subarray(offset, offset + 65_536));
        }
        await writable.write(piece);
      }
      await writable.close();
      const bytes = await (await handle.getFile()).arrayBuffer();
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }, SIZE);
  }

  /** Sends the picked file until the server holds two chunks, then reloads the page. */
  async function cutShortThenReload(page: Page) {
    const gate = await letTwoChunksThrough(page);
    await page.getByRole("button", { name: "choose files" }).click();
    await expect.poll(() => gate.stored.size, { timeout: 60_000 }).toBe(2);
    expect(await counted(page, "picks")).toBe(1);
    await page.reload();
    gate.release();
    const sent = watchChunks(page);
    const row = page.getByTestId("file-row").filter({ hasText: "picked.bin" });
    await expect(row).toContainText("Partly uploaded · 40%");
    return { sent, row };
  }

  inChrome(
    "goes on with one tap after a reload, without choosing the file again",
    async ({ chrome, baseURL }) => {
      const sender = await deviceWithPicker(chrome, "kept", baseURL);
      const { link } = await createSession(sender.page, { text: "Phim cưới" });
      const digest = await writePicked(sender.page);
      const { sent, row } = await cutShortThenReload(sender.page);

      await expect(row).toContainText("Press Resume and the rest will be sent");
      // Nothing is read again, nor sent, before the tap.
      await sender.page.waitForTimeout(1_000);
      expect(sent).toEqual([]);
      await row.getByRole("button", { name: "Resume" }).click();
      await expect(done(sender.page)).toHaveCount(1, { timeout: 90_000 });
      expect([...new Set(sent)].sort()).toEqual([2, 3, 4]);
      expect(await counted(sender.page, "picks")).toBe(0);

      const receiver = await newDevice(chrome, { baseURL });
      await receiver.page.goto(link);
      const got = await download(receiver.page, "picked.bin", "picked-received.bin");
      expect(sha256(got)).toBe(digest);
      await sender.context.close();
      await receiver.context.close();
    },
  );

  inChrome(
    "asks the browser for permission when it no longer has it",
    async ({ chrome, baseURL }) => {
      const sender = await deviceWithPicker(chrome, "given", baseURL);
      await createSession(sender.page, { text: "Phim cưới" });
      await writePicked(sender.page);
      const { sent, row } = await cutShortThenReload(sender.page);

      await row.getByRole("button", { name: "Resume" }).click();
      await expect(done(sender.page)).toHaveCount(1, { timeout: 90_000 });
      expect(await counted(sender.page, "asked")).toBe(1);
      expect(await counted(sender.page, "picks")).toBe(0);
      expect([...new Set(sent)].sort()).toEqual([2, 3, 4]);
      await expect(row).not.toContainText("Partly uploaded");
      await sender.context.close();
    },
  );

  inChrome(
    "asks for the file once the browser refuses to read it again",
    async ({ chrome, baseURL }) => {
      const sender = await deviceWithPicker(chrome, "refused", baseURL);
      await createSession(sender.page, { text: "Phim cưới" });
      await writePicked(sender.page);
      const { sent, row } = await cutShortThenReload(sender.page);

      await row.getByRole("button", { name: "Resume" }).click();
      await expect(row.getByTestId("half-sent-error")).toHaveText(
        "The browser did not let the page read the file again. Choose it again.",
      );
      expect(sent).toEqual([]);
      await row.getByRole("button", { name: "Choose the file again" }).click();
      await expect(done(sender.page)).toHaveCount(1, { timeout: 90_000 });
      expect(await counted(sender.page, "picks")).toBe(1);
      expect([...new Set(sent)].sort()).toEqual([2, 3, 4]);
      await sender.context.close();
    },
  );
});

test.describe("an upload in a Chromium that may crash reading a kept handle back", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "only Chromium has that file picker");

  test("keeps no handle there: the file is chosen again after a reload", async ({
    browser,
    baseURL,
  }) => {
    const sender = await deviceWithPicker(browser, "kept", baseURL);
    await createSession(sender.page, { text: "Phim cưới" });
    const film = fileOnDisk("film-3.bin");

    const gate = await letTwoChunksThrough(sender.page);
    const chooser = sender.page.waitForEvent("filechooser");
    await sender.page.getByRole("button", { name: "choose files" }).click();
    await (await chooser).setFiles(film);
    await expect.poll(() => gate.stored.size, { timeout: 60_000 }).toBe(2);
    // The page's own file input opened, not the picker that gives handles.
    expect(await counted(sender.page, "picks")).toBe(0);

    await sender.page.reload();
    const row = sender.page.getByTestId("file-row").filter({ hasText: "film-3.bin" });
    await expect(row).toContainText("The page was reloaded. Choose this same file again");
    await expect(row.getByRole("button", { name: "Resume" })).toHaveCount(0);

    gate.release();
    await row.getByTestId("pick-again-input").setInputFiles(film);
    await expect(done(sender.page)).toHaveCount(1, { timeout: 90_000 });
    await sender.context.close();
  });
});
