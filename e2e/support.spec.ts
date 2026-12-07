import { expect, test } from "@playwright/test";

import { newDevice, watchRequests } from "./helpers";

test.describe("the support button", () => {
  test("peeks over every sheet and opens the support dialog, which loads nothing from elsewhere", async ({
    browser,
  }) => {
    const { context, page } = await newDevice(browser);
    const watch = await watchRequests(page);
    await page.goto("/en");

    const puppy = page.getByRole("button", { name: "Feed Cún Nâu" });
    await expect(puppy).toBeVisible();
    await expect(puppy).toHaveAttribute("aria-haspopup", "dialog");

    // Pressed, it jumps out onto the dialog, which appears under it, and sits in its seat.
    await puppy.click();
    const dialog = page.getByRole("dialog", { name: "Give Cún Nâu a spoon of kibble" });
    await expect(dialog).toBeVisible();
    await expect(page.locator(".pup-jumper")).toHaveCount(0);
    await expect(dialog.locator(".pup-seat")).not.toHaveClass(/pup-seat-empty/);

    // The sponsor of the moment, its logo from this origin.
    const imprint = dialog.getByTestId("support-sponsor");
    await expect(imprint).toContainText("Bưu Thiếp Co.");
    const logo = imprint.locator("img");
    await expect(logo).toHaveAttribute("src", "/api/sponsors/e2e-sponsor/logo");
    await expect
      .poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(320);
    // The payments here are simulated, with no bank account, so it offers no transfer.
    await expect(dialog.getByRole("heading", { name: "By bank transfer" })).toHaveCount(0);

    // Escape: it jumps home, the dialog goes, and the puppy says thanks.
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(page.locator(".pup-bubble")).toHaveText("Thanks!");
    await expect(page.locator(".pup-jumper")).toHaveCount(0);

    // Another page, another sheet: the same puppy.
    await page.goto("/en/policy/terms");
    await expect(page.getByRole("button", { name: "Feed Cún Nâu" })).toBeVisible();

    expect(watch.outside).toEqual([]);
    expect(await watch.violations()).toEqual([]);
    await context.close();
  });

  test("begs in rhyme now and then", async ({ browser }) => {
    const { context, page } = await newDevice(browser);
    await page.clock.install();
    await page.goto("/en");
    const bubble = page.locator(".pup-bubble");
    const begging = page.locator('.pup[data-mood="begging"]');
    // The corner's puppy is drawn by the app, which by then has this one too.
    await expect(page.getByTestId("chat-dog")).toBeVisible();
    await expect(bubble).toHaveText("Hi!");
    await expect(begging).toHaveCount(0);

    // After a while it begs, verse by verse, and keeps quiet again.
    await page.clock.runFor(20_000);
    for (const verse of [
      "1 2 3, hen in a tree, spare a spoon for me?",
      "4 5 6, fox in the sticks, I don't play tricks",
      "6 7 8, goose at the gate, put some on my plate! 🪿",
    ]) {
      await expect(begging).toHaveCount(1);
      await expect(bubble).toHaveText(verse);
      await expect(bubble).toHaveCSS("opacity", "1");
      await page.clock.runFor(3_600);
    }
    await expect(begging).toHaveCount(0);
    await expect(bubble).toHaveCSS("opacity", "0");
    await context.close();
  });

  test("opens at once with reduced motion, and hands over to the plan dialog", async ({
    browser,
  }) => {
    const { context, page } = await newDevice(browser);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/en");

    await page.getByRole("button", { name: "Feed Cún Nâu" }).click();
    const dialog = page.getByRole("dialog", { name: "Give Cún Nâu a spoon of kibble" });
    await expect(dialog).toBeVisible();
    // No jump at all, not even for a moment: the puppy is already in its seat.
    expect(await page.locator(".pup-jumper").count()).toBe(0);
    await expect(dialog.locator(".pup-seat")).not.toHaveClass(/pup-seat-empty/);

    // A device without a key is offered the plan, in the plan's own dialog.
    await dialog.getByRole("button", { name: "See Plus" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: "Plus", exact: true })).toBeVisible();
    await context.close();
  });
});
