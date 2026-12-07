import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { createSession, download, makeFile, newDevice, sha256, typeCode, upload } from "./helpers";

const MiB = 1024 * 1024;
const CHUNK_PUT = /\/api\/sessions\/\d+\/files\/[0-9a-f]+\/chunks\/(\d+)$/;

const PUT_OUT = "The owner has just set a password. Enter it to get back in.";

/** Opens the owner's dialog of options. */
async function openOptions(owner: Page): Promise<void> {
  await owner.getByTestId("session-options").getByRole("button", { name: "Change" }).click();
}

async function closeDialog(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** Gives a session without a password one, as its owner does. */
async function setPassword(owner: Page, password: string): Promise<void> {
  await openOptions(owner);
  await owner.locator('input[name="new-password"]').fill(password);
  await owner.getByRole("button", { name: "Set password" }).click();
  await expect(owner.getByTestId("password-set")).toHaveText(password, { timeout: 30_000 });
  await closeDialog(owner);
}

/** Types the password on the page a session shows to a device that has to enter. */
async function enterPassword(page: Page, password: string): Promise<void> {
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Enter", exact: true }).click();
}

function fileRow(page: Page, name: string) {
  return page.getByTestId("file-row").filter({ hasText: name });
}

test.describe("a password set while the session runs", () => {
  test("puts the others out, and lets them back in as who they were", async ({ browser }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const password = "mèo-xanh-2026";
    const plan = makeFile("ke-hoach.txt", 4000, "text");
    const photo = makeFile("anh-cua-khach.bin", 5000, "random");
    const { link } = await createSession(owner.page, { files: [plan], membersEdit: true });
    const options = owner.page.getByTestId("session-options");
    await expect(options).toHaveText("No password · others can add and edit · Change");

    await guest.page.goto(link);
    await upload(guest.page, [photo]);
    await guest.page.getByTestId("note-text").fill("Khách đã tới");
    await expect(owner.page.getByTestId("note-text")).toHaveValue("Khách đã tới");
    // Only the owner is offered to change anything.
    await expect(guest.page.getByTestId("session-options")).toHaveCount(0);

    await setPassword(owner.page, password);
    await expect(options).toHaveText("With a password · others can add and edit · Change");
    // The owner stays, with everything in place.
    await expect(owner.page.getByTestId("file-row")).toHaveCount(2);

    await expect(guest.page.getByText(PUT_OUT)).toBeVisible();
    await expect(guest.page.getByTestId("file-row")).toHaveCount(0);
    await enterPassword(guest.page, "mèo-đỏ-2026");
    await expect(guest.page.getByRole("alert")).toContainText("Wrong code, password or link", {
      timeout: 30_000,
    });
    await enterPassword(guest.page, password);
    await expect(guest.page.getByTestId("file-row")).toHaveCount(2, { timeout: 30_000 });
    await expect(guest.page.getByTestId("note-text")).toHaveValue("Khách đã tới");
    // The same device as before: the file it sent is its own, the other is not.
    await expect(
      fileRow(guest.page, "anh-cua-khach.bin").getByRole("button", { name: "Delete" }),
    ).toBeVisible();
    await expect(
      fileRow(guest.page, "ke-hoach.txt").getByRole("button", { name: "Delete" }),
    ).toHaveCount(0);

    // Both hear of each other again.
    await owner.page.getByTestId("note-text").fill("Chào khách");
    await expect(guest.page.getByTestId("note-text")).toHaveValue("Chào khách");
    // After a reload too, with nothing to type.
    await guest.page.reload();
    await expect(guest.page.getByTestId("file-row")).toHaveCount(2);

    // Whoever comes later needs the password, also with the link shared before.
    const stranger = await newDevice(browser);
    await stranger.page.goto(link);
    await expect(stranger.page.getByText("is protected by a password")).toBeVisible();
    await enterPassword(stranger.page, password);
    const got = await download(stranger.page, "ke-hoach.txt", "ke-hoach-received.txt");
    expect(sha256(got)).toBe(sha256(plan));

    await owner.context.close();
    await guest.context.close();
    await stranger.context.close();
  });

  test("stops an upload of theirs, which goes on once they are back", async ({ browser }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const password = "mèo-xanh-2026";
    const { link } = await createSession(owner.page, { text: "Gửi phim", membersEdit: true });
    await guest.page.goto(link);
    await expect(guest.page.getByTestId("note-text")).toHaveValue("Gửi phim");

    // Five chunks. The first two arrive; the others wait until the guest is put out.
    const film = makeFile("phim-cua-khach.bin", 40 * MiB, "random");
    let stored = 0;
    let letGo: () => void = () => undefined;
    const putOut = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    await guest.page.route(CHUNK_PUT, async (route) => {
      const index = Number(CHUNK_PUT.exec(new URL(route.request().url()).pathname)?.[1]);
      if (index >= 2) await putOut;
      // The page gives up on the chunks it was sending when it is put out.
      await route
        .fetch()
        .then(async (response) => {
          if (response.ok()) stored += 1;
          await route.fulfill({ response });
        })
        .catch(() => undefined);
    });
    await guest.page.getByTestId("file-input").setInputFiles(film);
    await expect.poll(() => stored, { timeout: 60_000 }).toBe(2);

    await setPassword(owner.page, password);
    await expect(guest.page.getByText(PUT_OUT)).toBeVisible();
    letGo();
    await enterPassword(guest.page, password);
    await expect(
      guest.page.locator('[data-testid="transfer"][data-state="done"]').filter({
        hasText: "phim-cua-khach.bin",
      }),
    ).toBeVisible({ timeout: 90_000 });

    const got = await download(owner.page, "phim-cua-khach.bin", "phim-cua-khach-received.bin");
    expect(sha256(got)).toBe(sha256(film));
    await owner.context.close();
    await guest.context.close();
  });

  test("takes the place of an end-to-end link", async ({ browser }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const password = "mèo-xanh-2026";
    const contract = makeFile("hop-dong.pdf", 60_000, "random");
    const { code, link } = await createSession(owner.page, { endToEnd: true, files: [contract] });
    await guest.page.goto(link);
    await expect(guest.page.getByTestId("file-row")).toHaveCount(1);

    await openOptions(owner.page);
    await expect(owner.page.getByRole("dialog")).toContainText(
      "The link you shared will stop working",
    );
    await closeDialog(owner.page);
    await setPassword(owner.page, password);
    await expect(guest.page.getByText(PUT_OUT)).toBeVisible();
    await enterPassword(guest.page, password);
    await expect(guest.page.getByTestId("file-row")).toHaveCount(1, { timeout: 30_000 });

    // The old link asks for the password, and its secret is tried on nothing.
    const stranger = await newDevice(browser);
    let tries = 0;
    stranger.page.on("request", (request) => {
      if (request.url().endsWith("/join")) tries += 1;
    });
    await stranger.page.goto(link);
    await expect(stranger.page.getByText("is protected by a password")).toBeVisible();
    expect(tries).toBe(0);
    await enterPassword(stranger.page, password);
    const got = await download(stranger.page, "hop-dong.pdf", "hop-dong-received.pdf");
    expect(sha256(got)).toBe(sha256(contract));
    await expect(stranger.page).toHaveURL(new RegExp(`/s/${code}$`));

    // The link to share from now on carries no secret, also after a reload.
    await owner.page.reload();
    await owner.page.getByRole("button", { name: "Invite a device" }).click();
    await expect(owner.page.getByTestId("share-link")).toHaveText(new RegExp(`/s/${code}$`));
    await owner.context.close();
    await guest.context.close();
    await stranger.context.close();
  });

  test("has to be long enough, and can be a random one", async ({ browser }) => {
    const owner = await newDevice(browser);
    await createSession(owner.page, { text: "Ngắn" });
    await openOptions(owner.page);
    const dialog = owner.page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Set password" })).toBeDisabled();
    await dialog.locator('input[name="new-password"]').fill("ngắn");
    await dialog.getByRole("button", { name: "Set password" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Use at least 8 characters.");

    await dialog.getByRole("button", { name: "Generate" }).click();
    await dialog.getByRole("button", { name: "Set password" }).click();
    await expect(dialog.getByTestId("password-set")).toHaveText(/^[0-9a-z]{4}(-[0-9a-z]{4}){3}$/, {
      timeout: 30_000,
    });
    await owner.context.close();
  });
});

test.describe("a password the session has", () => {
  test("is changed or removed with the current one", async ({ browser }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const first = "mèo-xanh-2026";
    const second = "mèo-vàng-2026";
    const { link } = await createSession(owner.page, { password: first, text: "Trong phiên" });
    await guest.page.goto(link);
    await enterPassword(guest.page, first);
    const guestText = guest.page.getByTestId("note-text");
    await expect(guestText).toHaveValue("Trong phiên", { timeout: 30_000 });

    await openOptions(owner.page);
    const dialog = owner.page.getByRole("dialog");
    const current = dialog.locator('input[name="current-password"]');
    await current.fill("mèo-đỏ-2026");
    await dialog.locator('input[name="new-password"]').fill(second);
    await dialog.getByRole("button", { name: "Change password" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("That is not the current password.", {
      timeout: 30_000,
    });
    await expect(guestText).toBeVisible();

    await current.fill(first);
    await dialog.getByRole("button", { name: "Change password" }).click();
    await expect(dialog.getByTestId("password-set")).toHaveText(second, { timeout: 30_000 });
    await closeDialog(owner.page);
    await expect(guest.page.getByText(PUT_OUT)).toBeVisible();

    // Removing it needs the new one, and lets those outside back in without a word.
    await openOptions(owner.page);
    await current.fill(second);
    await dialog.getByRole("button", { name: "Remove password" }).click();
    await expect(dialog.getByRole("alert")).toContainText("The password is removed", {
      timeout: 30_000,
    });
    await closeDialog(owner.page);
    await expect(owner.page.getByTestId("session-options")).toContainText("No password");
    await expect(guestText).toHaveValue("Trong phiên", { timeout: 30_000 });

    const stranger = await newDevice(browser);
    await stranger.page.goto(link);
    await expect(stranger.page.getByTestId("note-text")).toHaveValue("Trong phiên");
    await owner.context.close();
    await guest.context.close();
    await stranger.context.close();
  });
});

test.describe("letting the others edit", () => {
  test("is turned on and off while the session runs", async ({ browser }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const { link } = await createSession(owner.page, { text: "Chỉ đọc" });
    await guest.page.goto(link);
    const guestText = guest.page.getByTestId("note-text");
    await expect(guestText).toHaveValue("Chỉ đọc");
    await expect(guest.page.getByTestId("read-only")).toBeVisible();

    await openOptions(owner.page);
    const box = owner.page.getByRole("dialog").locator('input[name="members-edit"]');
    await expect(box).not.toBeChecked();
    await box.check();
    await expect(guest.page.getByTestId("read-only")).toHaveCount(0);
    await upload(guest.page, [makeFile("them-vao.txt", 2000, "text")]);
    await guestText.fill("Khách sửa được");
    await expect(owner.page.getByTestId("note-text")).toHaveValue("Khách sửa được");

    await box.uncheck();
    await expect(guest.page.getByTestId("read-only")).toBeVisible();
    await expect(guestText).toHaveJSProperty("readOnly", true);
    await expect(guest.page.getByTestId("file-input")).toHaveCount(0);
    // Nor may the guest delete the file it added.
    await expect(
      fileRow(guest.page, "them-vao.txt").getByRole("button", { name: "Delete" }),
    ).toHaveCount(0);
    await closeDialog(owner.page);
    await expect(owner.page.getByTestId("session-options")).toContainText("others only download");

    // As it was left, for whoever comes or comes back.
    await guest.page.reload();
    await expect(guest.page.getByTestId("read-only")).toBeVisible();
    await owner.context.close();
    await guest.context.close();
  });
});

test("the owner who types the session's code is still its owner", async ({ browser }) => {
  const owner = await newDevice(browser);
  const { code } = await createSession(owner.page, { password: "mèo-xanh-2026", text: "Của tôi" });
  await typeCode(owner.page, code);
  await expect(owner.page).toHaveURL(new RegExp(`/s/${code}$`));
  await expect(owner.page.getByTestId("session-options")).toBeVisible();
  await owner.context.close();
});
