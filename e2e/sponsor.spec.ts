import { expect, test } from "@playwright/test";

import { createSession, newDevice, watchRequests } from "./helpers";

// Added by scripts/e2e-server.mjs through the sponsor script.
const SPONSOR_URL = "https://sponsor.example/?utm_source=onesend";

test.describe("the sponsor slot", () => {
  test("names the sponsor with a logo from this origin, on the start page and in a session", async ({
    browser,
  }) => {
    const sender = await newDevice(browser);
    const senderWatch = await watchRequests(sender.page);
    await sender.page.goto("/en");

    const imprint = sender.page.getByTestId("sponsor");
    await imprint.scrollIntoViewIfNeeded();
    await expect(imprint).toContainText("Postage paid");
    await expect(imprint).toContainText("Sponsored");
    await expect(imprint).toContainText("Free sessions are paid for by Bưu Thiếp Co.");
    // The link goes straight to the sponsor, in a tab that knows nothing of this one.
    await expect(imprint).toHaveAttribute("href", SPONSOR_URL);
    await expect(imprint).toHaveAttribute("target", "_blank");
    await expect(imprint).toHaveAttribute("rel", "sponsored noopener noreferrer");

    const logo = imprint.locator("img");
    await expect(logo).toHaveAttribute("src", "/api/sponsors/e2e-sponsor/logo");
    await expect
      .poll(() => logo.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth))
      .toBe(320);

    await sender.page.getByRole("button", { name: "VI", exact: true }).click();
    await expect(imprint).toContainText("Phiên miễn phí do Bưu Thiếp Co. trả cước");
    await sender.page.getByRole("button", { name: "EN", exact: true }).click();

    // A recipient lands on the session page, the one that holds the key: the slot is there too.
    const { link } = await createSession(sender.page, { text: "Xin chào" });
    const receiver = await newDevice(browser);
    const receiverWatch = await watchRequests(receiver.page);
    await receiver.page.goto(link);
    const theirs = receiver.page.getByTestId("sponsor");
    await theirs.scrollIntoViewIfNeeded();
    await expect(theirs).toContainText("Bưu Thiếp Co.");
    await expect
      .poll(() => theirs.locator("img").evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(320);

    // Nothing was fetched from the sponsor or anyone else, and the policy blocked nothing.
    expect(senderWatch.outside).toEqual([]);
    expect(receiverWatch.outside).toEqual([]);
    expect(await senderWatch.violations()).toEqual([]);
    expect(await receiverWatch.violations()).toEqual([]);

    await sender.context.close();
    await receiver.context.close();
  });
});
