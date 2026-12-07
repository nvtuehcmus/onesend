import { truncateSync, writeFileSync } from "node:fs";

import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { makeFile, newDevice, tmpPath, typeText } from "./helpers";

function sendButton(page: Page) {
  return page.getByRole("button", { name: "Send", exact: true });
}

test.describe("the start page", () => {
  test("gathers files and text, and sends them when asked to", async ({ browser }) => {
    const { context, page } = await newDevice(browser);
    await page.goto("/en");
    const steps = page.getByRole("list", { name: "How to send" });
    await expect(steps.locator('[aria-current="step"]')).toContainText("Choose files or text");
    await expect(sendButton(page)).toBeDisabled();

    await page
      .getByTestId("file-input")
      .setInputFiles([
        makeFile("bao-gia.txt", 2000, "text"),
        makeFile("chon-nham.txt", 2000, "text"),
      ]);
    const chosen = page.getByTestId("chosen-file");
    await expect(chosen).toHaveCount(2);
    await expect(steps.locator('[aria-current="step"]')).toContainText("Press Send");
    await page.getByRole("button", { name: "Remove chon-nham.txt" }).click();
    await expect(chosen).toHaveCount(1);
    // Files chosen later join those chosen before.
    await page.getByTestId("file-input").setInputFiles([makeFile("hop-dong.txt", 2000, "text")]);
    await expect(chosen).toHaveText([/bao-gia\.txt/, /hop-dong\.txt/]);

    await typeText(page, "Hẹn 9 giờ");
    // The files stay in sight beside the text, and the text beside the files.
    await expect(chosen).toHaveCount(2);
    await page.getByRole("tab", { name: "File", exact: true }).click();
    await expect(page.getByTestId("chosen-text")).toContainText("Hẹn 9 giờ");

    // Nothing has been sent so far.
    await expect(page).toHaveURL(/\/en$/);
    await sendButton(page).click();
    await expect(page).toHaveURL(/\/s\/[1-9][0-9]{7}$/, { timeout: 60_000 });
    await expect(page.getByTestId("file-row")).toHaveCount(2, { timeout: 60_000 });
    await expect(page.getByTestId("note-text")).toHaveValue("Hẹn 9 giờ");
    await context.close();
  });

  test("has a text box no phone zooms in on", async ({ browser }) => {
    const { context, page } = await newDevice(browser, { hasTouch: true });
    await page.goto("/en");
    await typeText(page, "Hẹn 9 giờ");
    await expect(page.locator('textarea[name="send-text"]')).toHaveCSS("font-size", "16px");
    await context.close();
  });

  test("says when the files are more than a session holds, before any is sent", async ({
    browser,
  }) => {
    const { context, page } = await newDevice(browser);
    await page.goto("/en");
    await expect(page.getByTestId("free-limits")).toContainText("2 GB a session");
    // A file that takes no room on the disk.
    const film = tmpPath("phim-dai.bin");
    writeFileSync(film, "");
    truncateSync(film, 3 * 1024 ** 3);
    await page
      .getByTestId("file-input")
      .setInputFiles([makeFile("bao-gia.txt", 2000, "text"), film]);
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("That is more than this session can hold (2 GB).");
    await expect(sendButton(page)).toBeDisabled();

    // The plan that holds more is one press away.
    await alert.getByRole("button", { name: "Upgrade" }).click();
    await expect(page.locator("dialog[open]").getByTestId("benefits")).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Remove phim-dai.bin" }).click();
    await expect(alert).toHaveCount(0);
    await expect(sendButton(page)).toBeEnabled();
    await context.close();
  });

  test("has the options open, with no box for the way in that needs no choosing", async ({
    browser,
  }) => {
    const { context, page } = await newDevice(browser);
    await page.goto("/en");
    const password = page.locator('input[name="mode"][value="password"]');
    const link = page.locator('input[name="mode"][value="link"]');
    await expect(page.locator('input[name="mode"]')).toHaveCount(2);
    await expect(password).toBeVisible();
    await expect(page.getByLabel("Let others edit")).toBeVisible();

    // One of them at a time, or neither.
    await password.check();
    await link.check();
    await expect(password).not.toBeChecked();
    await expect(page.locator('input[name="password"]')).toHaveCount(0);
    await link.uncheck();
    await expect(password).not.toBeChecked();

    await typeText(page, "Chào bạn");
    await sendButton(page).click();
    await expect(page.getByTestId("session-options")).toContainText("No password", {
      timeout: 60_000,
    });
    await context.close();
  });

  test("asks for a longer password where it was typed", async ({ browser }) => {
    const { context, page } = await newDevice(browser);
    await page.goto("/en");
    const password = page.locator('input[name="password"]');
    await page.locator('input[name="mode"][value="password"]').check();
    await password.fill("ngắn");
    await page.getByText("Options", { exact: true }).click();
    await typeText(page, "Bí mật");
    await expect(password).toBeHidden();
    await sendButton(page).click();
    await expect(page.getByRole("alert")).toHaveText("Use at least 8 characters.");
    await expect(password).toBeFocused();
    await expect(page).toHaveURL(/\/en$/);
    await context.close();
  });

  test("has a side for whoever receives, with the code to type at once", async ({ browser }) => {
    const { context, page } = await newDevice(browser);
    await page.goto("/en");
    const send = page.getByRole("tab", { name: "Send", exact: true });
    const receive = page.getByRole("tab", { name: "Receive", exact: true });
    const code = page.locator('input[name="code"]');
    await expect(send).toHaveAttribute("aria-selected", "true");
    await expect(code).toBeHidden();

    await receive.click();
    await expect(code).toBeFocused();
    await expect(page.getByTestId("file-input")).toHaveCount(1);
    await expect(sendButton(page)).toBeHidden();
    await page.keyboard.type("1234");
    await page.getByRole("button", { name: "Receive", exact: true }).click();
    await expect(page.getByRole("alert")).toHaveText("A session code has 8 digits.");

    // With the keyboard: one stop for both tabs, and the arrows between them.
    await receive.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(send).toBeFocused();
    await expect(send).toHaveAttribute("aria-selected", "true");
    await expect(sendButton(page)).toBeVisible();
    await context.close();
  });
});
