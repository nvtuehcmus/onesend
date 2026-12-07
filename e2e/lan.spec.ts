import type { Locator } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { createSession, download, makeFile, newDevice, sha256 } from "./helpers";

/**
 * Puts the caret at the start or the end of a note. Keyboard shortcuts for
 * that differ between systems (Ctrl+Home is not one on macOS).
 */
async function caretAt(note: Locator, where: "start" | "end"): Promise<void> {
  await note.focus();
  await note.evaluate((element: HTMLTextAreaElement, end) => {
    let at = 0;
    if (end) at = element.value.length;
    element.setSelectionRange(at, at);
  }, where === "end");
}

test.describe("devices on the same network", () => {
  test("take a file straight from the device that sent it, not from the server", async ({
    browser,
    baseURL,
  }) => {
    // Firefox gathers no network address at all for a page on "localhost"
    // (it treats it as a local app); the same server at 127.0.0.1 is fine.
    const lanBase = baseURL!.replace("//localhost:", "//127.0.0.1:");
    const sender = await newDevice(browser, { baseURL: lanBase });
    const receiver = await newDevice(browser, { baseURL: lanBase });
    const photo = makeFile("anh-ky-nghi.bin", 3 * 1024 * 1024 + 777, "random");
    const { link } = await createSession(sender.page, { files: [photo] });

    const fromServer: string[] = [];
    receiver.page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.includes("/chunks/")) fromServer.push(path);
    });
    await receiver.page.goto(link);
    // Nobody picks anything: the two find each other, and the sender offers its copy.
    const row = receiver.page.getByTestId("file-row").filter({ hasText: "anh-ky-nghi.bin" });
    await expect(row).toHaveAttribute("data-nearby", "true", { timeout: 30_000 });

    const got = await download(receiver.page, "anh-ky-nghi.bin", "nearby-photo.bin");
    expect(sha256(got)).toBe(sha256(photo));
    expect(fromServer).toEqual([]);

    await sender.context.close();
    await receiver.context.close();
  });
});

test.describe("the shared note", () => {
  test("shows what one device types on the others, which can change it; the server holds it sealed", async ({
    browser,
  }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const sent: Buffer[] = [];
    owner.page.on("request", (request) => {
      if (request.method() === "POST" && new URL(request.url()).pathname.endsWith("/note")) {
        const body = request.postDataBuffer();
        if (body) sent.push(body);
      }
    });
    // The text sent from the start page is the session's text.
    // The sender lets the others change the text.
    const { link } = await createSession(owner.page, {
      text: "Địa chỉ: 12 Nguyễn",
      membersEdit: true,
    });
    await guest.page.goto(link);
    await expect(guest.page.getByTestId("session-code")).toBeVisible();

    const ownerNote = owner.page.getByTestId("note-text");
    const guestNote = guest.page.getByTestId("note-text");
    await expect(guestNote).toHaveValue("Địa chỉ: 12 Nguyễn");
    await caretAt(ownerNote, "end");
    await owner.page.keyboard.type(" Huệ");
    await expect(guestNote).toHaveValue("Địa chỉ: 12 Nguyễn Huệ");
    await expect(owner.page.getByTestId("note-status")).toHaveText("Saved");

    await caretAt(guestNote, "end");
    await guest.page.keyboard.type(", Q.1");
    await expect(ownerNote).toHaveValue("Địa chỉ: 12 Nguyễn Huệ, Q.1");

    // A device that opens the session later reads the note from the server.
    const late = await newDevice(browser);
    await late.page.goto(link);
    await expect(late.page.getByTestId("note-text")).toHaveValue("Địa chỉ: 12 Nguyễn Huệ, Q.1");

    // What the server was sent is sealed: the text is not in it.
    expect(sent.length).toBeGreaterThan(0);
    for (const body of sent) expect(body.toString("utf8")).not.toContain("Nguy");

    for (const device of [owner, guest, late]) await device.context.close();
  });

  test("keeps what two devices type at the same moment, each where it was typed", async ({
    browser,
  }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const { link } = await createSession(owner.page, { text: "giữa", membersEdit: true });
    await guest.page.goto(link);
    const ownerNote = owner.page.getByTestId("note-text");
    const guestNote = guest.page.getByTestId("note-text");
    await expect(guestNote).toHaveValue("giữa");

    await caretAt(ownerNote, "start");
    await caretAt(guestNote, "end");
    await Promise.all([
      owner.page.keyboard.type("đầu ", { delay: 60 }),
      guest.page.keyboard.type(" cuối", { delay: 60 }),
    ]);
    await expect(ownerNote).toHaveValue("đầu giữa cuối");
    await expect(guestNote).toHaveValue("đầu giữa cuối");

    await owner.context.close();
    await guest.context.close();
  });
});
