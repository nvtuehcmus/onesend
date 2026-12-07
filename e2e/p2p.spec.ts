import type { Browser, Download } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { makeFile, newDevice, sha256, tmpPath } from "./helpers";

/** A device that has chosen P2P mode on the start page, under a name of its own. */
async function deviceNamed(browser: Browser, baseURL: string | undefined, name: string) {
  // Firefox gathers no network address at all for a page on "localhost": see lan.spec.ts.
  const device = await newDevice(browser, {
    baseURL: baseURL!.replace("//localhost:", "//127.0.0.1:"),
  });
  await device.page.goto("/en");
  await device.page.getByRole("link", { name: "Nearby · P2P" }).click();
  await expect(device.page).toHaveURL(/\/en\/p2p$/);
  const field = device.page.getByLabel("Device name");
  await field.fill(name);
  await field.press("Enter");
  return device;
}

test.describe("P2P mode", () => {
  test("connects two devices on one network once both people want to, and moves files and text between them", async ({
    browser,
    baseURL,
  }) => {
    const laptop = await deviceNamed(browser, baseURL, "Laptop");
    const phone = await deviceNamed(browser, baseURL, "Phone");

    // The other person declines at first.
    await laptop.page.getByRole("button", { name: "Connect Phone" }).click({ timeout: 30_000 });
    const asked = phone.page.getByRole("dialog");
    await expect(asked).toContainText("Laptop wants to connect");
    await asked.getByRole("button", { name: "Decline" }).click();
    await expect(laptop.page.getByTestId("device")).toContainText("Declined");
    await laptop.page.getByRole("button", { name: "Connect Phone" }).click();
    await asked.getByRole("button", { name: "Accept" }).click();
    await expect(laptop.page.getByRole("heading", { level: 1 })).toHaveText("Phone");
    await expect(phone.page.getByRole("heading", { level: 1 })).toHaveText("Laptop");

    const toServer: string[] = [];
    for (const { page } of [laptop, phone]) {
      page.on("request", (request) => toServer.push(new URL(request.url()).pathname));
    }
    const files = [
      makeFile("anh-da-lat.jpg", 3 * 1024 * 1024 + 777, "random"),
      makeFile("cai-dat.exe", 5000, "random"),
    ];
    await laptop.page.getByTestId("file-input").setInputFiles(files);
    const offer = phone.page.getByTestId("offer");
    await expect(offer).toContainText("2 files");
    await expect(offer).toContainText("This type of file can run code when opened.");
    const saved: Download[] = [];
    phone.page.on("download", (file) => saved.push(file));
    await offer.getByRole("button", { name: "Receive" }).click();
    for (const { page } of [laptop, phone]) {
      const done = page.locator('[data-testid="transfer"][data-state="done"]');
      await expect(done).toHaveCount(2, { timeout: 60_000 });
    }
    const names = saved.map((file) => file.suggestedFilename());
    expect(names).toEqual(["anh-da-lat.jpg", "cai-dat.exe"]);
    for (const [index, sent] of files.entries()) {
      const target = tmpPath(`p2p-${names[index]}`);
      await saved[index]!.saveAs(target);
      expect(sha256(target)).toBe(sha256(sent));
    }

    await laptop.page.getByTestId("note-text").fill("Hẹn 9 giờ");
    await expect(phone.page.getByTestId("note-text")).toHaveValue("Hẹn 9 giờ");
    // The server heard nothing of all this.
    expect(toServer.filter((path) => path.startsWith("/api/"))).toEqual([]);

    // One leaves: the other is told, keeps what it has, and can look again.
    await phone.page.getByRole("button", { name: "Disconnect" }).click();
    await expect(laptop.page.getByRole("alert")).toContainText("Phone has disconnected.");
    await expect(laptop.page.getByTestId("note-text")).toHaveValue("Hẹn 9 giờ");
    await laptop.page.getByRole("button", { name: "Find another device" }).click();
    await expect(laptop.page.getByTestId("device")).toContainText("Phone", { timeout: 30_000 });

    await laptop.context.close();
    await phone.context.close();
  });
});
