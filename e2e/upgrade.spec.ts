import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { newDevice, typeText } from "./helpers";

/**
 * Buys the plan on the start page with the simulated payment and returns the
 * key it shows. `choose` sets the dials first; without it the dialog's own
 * choice is bought (a week, 100 GB).
 */
async function buyKey(page: Page, choose?: (dialog: Locator) => Promise<void>): Promise<string> {
  await page.goto("/en");
  await page.getByTestId("upgrade-button").click();
  const dialog = page.locator("dialog[open]");
  if (choose) await choose(dialog);
  await dialog.getByRole("button", { name: /^Buy · ₫/ }).click();
  await expect(dialog.getByTestId("order-reference")).toHaveText(/^OS[0-9A-Z]{8}$/);
  await dialog.getByRole("button", { name: "Simulate payment" }).click();
  const key = (await dialog.getByTestId("pass-key").textContent())!.trim();
  await dialog.getByRole("button", { name: "Done" }).click();
  return key;
}

/** Opens the key form on the start page and submits the key. */
async function enterKey(page: Page, key: string): Promise<void> {
  await page.goto("/en");
  await page.getByTestId("upgrade-button").click();
  const dialog = page.locator("dialog[open]");
  await dialog.getByRole("button", { name: "Enter it" }).click();
  await dialog.locator('input[name="pass-key"]').fill(key);
  await dialog.getByRole("button", { name: "Use on this device" }).click();
}

test.describe("the paid plan", () => {
  test("shows its benefits, sells a key, and upgrades the sessions this device creates", async ({
    browser,
  }) => {
    const buyer = await newDevice(browser);
    await buyer.page.goto("/en");
    await expect(buyer.page.getByTestId("sponsor")).toBeVisible();
    await buyer.page.getByTestId("upgrade-button").click();
    const benefits = buyer.page.locator("dialog[open]").getByTestId("benefits");
    await expect(benefits).toContainText("100 GB for the key");
    await expect(benefits).toContainText("2 GB a session");
    // A plan is its space, its lifetime and the free daily allowance it lifts,
    // plus the key's devices: no counts of files or downloads.
    await expect(benefits.locator("tbody tr")).toHaveCount(4);
    await expect(benefits).not.toContainText("Downloads");
    // Two dials, days and space; the price follows them. It opens on a week of 100 GB.
    const dialog = buyer.page.locator("dialog[open]");
    const price = dialog.getByTestId("plus-price");
    const days = dialog.getByLabel("Keep files for");
    const space = dialog.getByLabel("Space");
    await expect(days).toHaveValue("7");
    await expect(price).toHaveText("₫72,000");
    await days.press("Home");
    await expect(price).toHaveText("₫15,000");
    await expect(dialog.getByRole("button", { name: "Buy · ₫15,000" })).toBeVisible();
    await space.press("End");
    await expect(benefits).toContainText("2 TB for the key");
    await expect(price).toHaveText("₫113,000");
    await days.press("End");
    await expect(dialog).toContainText("30 days");
    await buyer.page.keyboard.press("Escape");

    const key = await buyKey(buyer.page);
    expect(key).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){4}$/);
    await expect(buyer.page.getByTestId("upgrade-button")).toContainText("Plus");
    // A Plus device pays its own postage: no sponsor slot.
    await expect(buyer.page.getByTestId("sponsor")).toHaveCount(0);

    await typeText(buyer.page, "Plus");
    await buyer.page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(buyer.page).toHaveURL(/\/s\/[1-9][0-9]{7}$/, { timeout: 60_000 });
    await expect(buyer.page.getByTestId("session-plan")).toBeVisible();
    await expect(buyer.page.getByTestId("sponsor")).toHaveCount(0);
    await buyer.context.close();
  });

  test("puts a key on three devices at most; signing one out makes room", async ({ browser }) => {
    const [first, second, third, fourth] = await Promise.all(
      [0, 1, 2, 3].map(() => newDevice(browser)),
    );
    const key = await buyKey(first!.page, (dialog) =>
      dialog.getByLabel("Keep files for").press("Home"),
    );
    for (const device of [second!, third!]) {
      await enterKey(device.page, key);
      await expect(device.page.locator("dialog[open]").getByTestId("pass-devices")).toContainText(
        "this device",
      );
    }

    await enterKey(fourth!.page, key);
    const dialog = fourth!.page.locator("dialog[open]");
    await expect(dialog.getByRole("heading", { name: "The key is on 3 devices" })).toBeVisible();
    // The oldest device is listed first: the one that bought the key.
    await dialog
      .getByTestId("pass-devices")
      .getByRole("button", { name: "Sign out" })
      .first()
      .click();
    await expect(dialog.getByTestId("pass-devices")).toContainText("this device");

    // The device that was signed out finds out the next time it looks.
    await first!.page.reload();
    await expect(first!.page.getByTestId("upgrade-button")).toContainText("Upgrade");
    await expect(first!.page.getByTestId("sponsor")).toBeVisible();

    for (const device of [first!, second!, third!, fourth!]) await device.context.close();
  });
});
