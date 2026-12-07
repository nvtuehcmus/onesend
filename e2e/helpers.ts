import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Browser, BrowserContext, Page } from "@playwright/test";
import { expect } from "@playwright/test";

const TMP = path.join(import.meta.dirname, ".tmp");

export function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/** Writes a test file and returns its path. `kind` decides whether it compresses. */
export function makeFile(name: string, bytes: number, kind: "text" | "random"): string {
  mkdirSync(TMP, { recursive: true });
  const target = path.join(TMP, name);
  if (kind === "random") {
    writeFileSync(target, randomBytes(bytes));
  } else {
    const line = "2026-12-01 10:00:00 INFO đã phục vụ yêu cầu status=200 path=/api/sessions\n";
    writeFileSync(
      target,
      Buffer.from(line.repeat(Math.ceil(bytes / line.length))).subarray(0, bytes),
    );
  }
  return target;
}

export function tmpPath(name: string): string {
  mkdirSync(TMP, { recursive: true });
  return path.join(TMP, name);
}

/**
 * Records what a page asks of any other origin and every request its Content
 * Security Policy blocked. Call before the page loads anything.
 */
export async function watchRequests(page: Page) {
  const outside: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.hostname !== "localhost") outside.push(url.href);
  });
  await page.addInitScript(() => {
    const seen: string[] = [];
    Object.assign(window, { __violations: seen });
    document.addEventListener("securitypolicyviolation", (event) => {
      seen.push(`${event.violatedDirective} ${event.blockedURI}`);
    });
  });
  return {
    outside,
    violations: () =>
      page.evaluate(() => (window as unknown as { __violations: string[] }).__violations),
  };
}

/**
 * A fresh browser profile, as another device would be. The direct file picker
 * is removed so downloads go through the service worker and surface as real
 * browser downloads, which a test can capture.
 */
export async function newDevice(
  browser: Browser,
  options: { baseURL?: string; acceptDownloads?: boolean; hasTouch?: boolean } = {},
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ locale: "en-US", ...options });
  await context.addInitScript(() => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
  });
  const page = await context.newPage();
  return { context, page };
}

/**
 * Creates a session the way a person does, on the start page: chooses files,
 * types text, or both, and presses Send. Waits until the files are uploaded,
 * and returns the code and the share link from the invite dialog. With
 * `membersEdit` the sender lets the others add files and edit the text;
 * without it they only download and read, as the page has it by default. That,
 * a `password` and `endToEnd` are chosen under the options; without the last
 * two, the session is quick, the page's default.
 */
export async function createSession(
  page: Page,
  options: {
    password?: string;
    endToEnd?: boolean;
    files?: string[];
    text?: string;
    membersEdit?: boolean;
  },
): Promise<{ code: string; link: string }> {
  await page.goto("/en");
  if (options.membersEdit) await page.locator('input[name="members-edit"]').check();
  if (options.password !== undefined) {
    await page.locator('input[name="mode"][value="password"]').check();
    await page.locator('input[name="password"]').fill(options.password);
  }
  if (options.endToEnd) await page.locator('input[name="mode"][value="link"]').check();
  if (options.text !== undefined) await typeText(page, options.text);
  if (options.files?.length) {
    await page.getByTestId("file-input").setInputFiles(options.files);
  }
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page).toHaveURL(/\/s\/[1-9][0-9]{7}$/, { timeout: 60_000 });
  if (options.files?.length) {
    await expect(page.locator('[data-testid="transfer"][data-state="done"]')).toHaveCount(
      options.files.length,
      { timeout: 90_000 },
    );
  }
  const code = new URL(page.url()).pathname.split("/").pop()!;
  // The link and the QR code wait in the invite dialog.
  await page.getByRole("button", { name: "Invite a device" }).click();
  const link = (await page.getByTestId("share-link").textContent())!.trim();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("share-link")).toHaveCount(0);
  return { code, link };
}

/** Types text to send, on the start page. */
export async function typeText(page: Page, text: string): Promise<void> {
  await page.getByRole("tab", { name: "Text", exact: true }).click();
  await page.locator('textarea[name="send-text"]').fill(text);
}

/** Types a session's code on the start page, as whoever receives does. */
export async function typeCode(page: Page, code: string): Promise<void> {
  await page.goto("/en");
  await page.getByRole("tab", { name: "Receive", exact: true }).click();
  await page.locator('input[name="code"]').fill(code);
  await page.getByRole("button", { name: "Receive", exact: true }).click();
}

/** Uploads files through the page and waits until each transfer reports done. */
export async function upload(page: Page, files: string[]): Promise<void> {
  await page.getByTestId("file-input").setInputFiles(files);
  await expect(page.locator('[data-testid="transfer"][data-state="done"]')).toHaveCount(
    files.length,
    { timeout: 90_000 },
  );
}

/** Clicks Download on a file row, accepting the recipient notice if it shows, and saves the file. */
export async function download(page: Page, fileName: string, saveAs: string): Promise<string> {
  const row = page.getByTestId("file-row").filter({ hasText: fileName });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const started = page.waitForEvent("download", { timeout: 60_000 });
  await row.getByRole("button", { name: "Download" }).click();
  const notice = page.getByRole("button", { name: "I understand" });
  if (await notice.isVisible().catch(() => false)) await notice.click();
  const file = await started;
  const target = tmpPath(saveAs);
  await file.saveAs(target);
  return target;
}
