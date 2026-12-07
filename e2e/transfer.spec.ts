import { statSync } from "node:fs";
import path from "node:path";

import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { createSession, download, makeFile, newDevice, sha256, typeCode, upload } from "./helpers";

test.describe("a session without a password", () => {
  test("moves files from one device to another, byte for byte", async ({ browser }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser);

    // One file that compresses and spans several chunks, one that does not compress.
    // Sending them from the start page makes the session.
    const log = makeFile("server.log", 20 * 1024 * 1024, "text");
    const blob = makeFile("holiday-photo.bin", 3 * 1024 * 1024, "random");
    const { code, link } = await createSession(sender.page, { files: [log, blob] });
    // The code alone opens it, so the link is just the session's address.
    expect(link).toMatch(new RegExp(`/s/${code}$`));
    // The sender leaves: what it sent stays on the server, for whoever comes with the code.
    await sender.context.close();

    await receiver.page.goto(link);
    await expect(receiver.page.getByTestId("session-code")).toContainText(code.slice(0, 4));
    await expect(receiver.page.getByTestId("file-row")).toHaveCount(2);

    const gotLog = await download(receiver.page, "server.log", "received-server.log");
    expect(statSync(gotLog).size).toBe(statSync(log).size);
    expect(sha256(gotLog)).toBe(sha256(log));

    // The notice was accepted once; the second download starts directly.
    await expect(receiver.page.getByRole("button", { name: "I understand" })).toBeHidden();
    const gotBlob = await download(receiver.page, "holiday-photo.bin", "received-photo.bin");
    expect(sha256(gotBlob)).toBe(sha256(blob));

    // The download worker is registered for its own path only: the page is
    // not under it, so the app's requests (uploads and their bodies) never
    // pass through it.
    const worker = await receiver.page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration("/dl/");
      let scope: string | null = null;
      if (registration) scope = new URL(registration.scope).pathname;
      return {
        scope,
        controlled: navigator.serviceWorker.controller !== null,
      };
    });
    expect(worker).toEqual({ scope: "/dl/", controlled: false });

    await receiver.context.close();
  });

  test("works whole on a device with little memory, in 8 MiB chunks everywhere", async ({
    browser,
  }) => {
    const MiB = 1024 * 1024;
    const strong = await newDevice(browser);
    const weak = await newDevice(browser);
    // What Chromium tells on a computer with 8 GB or more, and on one with 2 GB.
    // Told the same way to every engine, so the test does not depend on the
    // machine it runs on.
    for (const [device, memory] of [
      [strong, 8],
      [weak, 2],
    ] as const) {
      await device.context.addInitScript((gib) => {
        Object.defineProperty(Navigator.prototype, "deviceMemory", {
          get: () => gib,
          configurable: true,
        });
      }, memory);
    }
    const declaredChunkSizes = (page: Page): number[] => {
      const sizes: number[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST" && /\/api\/sessions\/\d+\/files$/.test(request.url())) {
          sizes.push((request.postDataJSON() as { chunkSize: number }).chunkSize);
        }
      });
      return sizes;
    };

    // Larger chunks uploaded slower on onesend.click, so no device sends any.
    const strongSizes = declaredChunkSizes(strong.page);
    const fromStrong = makeFile("from-strong.bin", 40 * MiB, "random");
    const { link } = await createSession(strong.page, { files: [fromStrong], membersEdit: true });
    expect(strongSizes).toEqual([8 * MiB]);

    // The weak device moves fewer chunks at once, and both ways stay whole.
    const weakSizes = declaredChunkSizes(weak.page);
    await weak.page.goto(link);
    const fromWeak = makeFile("from-weak.bin", 20 * MiB, "random");
    await upload(weak.page, [fromWeak]);
    expect(weakSizes).toEqual([8 * MiB]);
    const onWeak = await download(weak.page, "from-strong.bin", "from-strong-on-weak.bin");
    expect(sha256(onWeak)).toBe(sha256(fromStrong));
    const onStrong = await download(strong.page, "from-weak.bin", "from-weak-on-strong.bin");
    expect(sha256(onStrong)).toBe(sha256(fromWeak));

    await strong.context.close();
    await weak.context.close();
  });

  test("is made by sending text, which the other device reads", async ({ browser }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser);
    const { link } = await createSession(sender.page, { text: "Mật khẩu wifi: cà-phê-sữa-đá" });
    await expect(sender.page.getByTestId("note-text")).toHaveValue("Mật khẩu wifi: cà-phê-sữa-đá");
    await expect(sender.page.getByTestId("note-status")).toHaveText("Saved");

    await receiver.page.goto(link);
    await expect(receiver.page.getByTestId("note-text")).toHaveValue(
      "Mật khẩu wifi: cà-phê-sữa-đá",
    );
    await expect(receiver.page.getByTestId("file-row")).toHaveCount(0);
    await sender.context.close();
    await receiver.context.close();
  });

  test("sends only ciphertext and never the file name", async ({ browser }) => {
    const sender = await newDevice(browser);
    const bodies: Buffer[] = [];
    const paths: string[] = [];
    sender.page.on("request", (request) => {
      paths.push(new URL(request.url()).pathname + new URL(request.url()).search);
      const body = request.postDataBuffer();
      if (body) bodies.push(body);
    });

    const secret = makeFile("top-secret-budget.csv", 300 * 1024, "text");
    await createSession(sender.page, { files: [secret] });

    const everything = Buffer.concat(bodies).toString("latin1");
    expect(bodies.length).toBeGreaterThan(1);
    expect(everything).not.toContain("top-secret-budget");
    expect(paths.join("\n")).not.toContain("top-secret-budget");
    expect(everything).not.toContain("status=200");

    await sender.context.close();
  });

  test("survives a reload on the sending device", async ({ browser }) => {
    const sender = await newDevice(browser);
    const { code } = await createSession(sender.page, {
      files: [makeFile("notes.txt", 2000, "text")],
    });
    // More can be added from the session page.
    await upload(sender.page, [makeFile("more-notes.txt", 1500, "text")]);

    await sender.page.reload();
    await expect(sender.page.getByTestId("session-code")).toContainText(code.slice(0, 4));
    await expect(sender.page.getByTestId("file-row")).toHaveCount(2);
    // Still the owner: the controls are there.
    await expect(sender.page.getByRole("button", { name: "Destroy" })).toBeVisible();
    await sender.context.close();
  });

  test("is entered by typing its 8-digit code, and nothing else", async ({ browser }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const note = makeFile("ghi-chu.txt", 3000, "text");
    const { code } = await createSession(owner.page, { files: [note] });

    await typeCode(guest.page, code);
    await expect(guest.page).toHaveURL(new RegExp(`/s/${code}$`), { timeout: 30_000 });
    await expect(guest.page.locator('input[name="password"]')).toHaveCount(0);
    const got = await download(guest.page, "ghi-chu.txt", "received-ghi-chu.txt");
    expect(sha256(got)).toBe(sha256(note));

    // The owner's invite dialog says who can come in: anyone with the code.
    await owner.page.getByRole("button", { name: "Invite a device" }).click();
    await expect(owner.page.getByText("Anyone with the 8-digit code")).toBeVisible();
    await owner.page.getByRole("button", { name: "Close" }).click();
    await owner.context.close();
    await guest.context.close();
  });
});

test.describe("a session protected by a password", () => {
  test("lets in the right password and refuses a wrong one", async ({ browser }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const password = "con-meo-xanh-2026";
    const report = makeFile("báo cáo quý 4.txt", 50_000, "text");
    const { code, link } = await createSession(owner.page, { password, files: [report] });
    // No secret in the link: the password is the secret.
    expect(link.endsWith(`/s/${code}`)).toBe(true);

    await typeCode(guest.page, code);
    await guest.page.locator('input[name="password"]').fill("con-meo-do-2026");
    await guest.page.getByRole("button", { name: "Receive", exact: true }).click();
    await expect(guest.page.getByRole("alert")).toContainText("Wrong code, password or link", {
      timeout: 30_000,
    });

    await guest.page.locator('input[name="password"]').fill(password);
    await guest.page.getByRole("button", { name: "Receive", exact: true }).click();
    await expect(guest.page).toHaveURL(new RegExp(`/s/${code}$`), { timeout: 30_000 });

    const got = await download(guest.page, "báo cáo quý 4.txt", "received-report.txt");
    expect(sha256(got)).toBe(sha256(report));
    expect(path.basename(got)).toBe("received-report.txt");

    await owner.context.close();
    await guest.context.close();
  });
});

test.describe("an end-to-end session", () => {
  test("opens only through its link, whose secret never reaches the server", async ({
    browser,
  }) => {
    const owner = await newDevice(browser);
    const guest = await newDevice(browser);
    const stranger = await newDevice(browser);
    // Everything both devices send, to look for the link secret in it. An
    // address goes without the part after `#`, which browsers never send
    // (Playwright still reports it with a page's own address).
    const sent: Buffer[] = [];
    for (const device of [owner, guest]) {
      device.page.on("request", (request) => {
        sent.push(Buffer.from(request.url().split("#")[0]!));
        sent.push(Buffer.from(JSON.stringify(request.headers())));
        const body = request.postDataBuffer();
        if (body) sent.push(body);
      });
    }

    const contract = makeFile("hợp đồng.pdf", 200_000, "random");
    const { code, link } = await createSession(owner.page, { endToEnd: true, files: [contract] });
    // The secret is after `#`, the part of an address browsers keep to themselves.
    const fragment = /#k=([A-Za-z0-9_-]{43})$/.exec(link);
    expect(fragment).not.toBeNull();

    // The code alone opens nothing.
    await typeCode(stranger.page, code);
    await expect(stranger.page.getByRole("alert")).toContainText(
      "opens only through the link or QR code",
      { timeout: 30_000 },
    );

    // The link does, and the page then takes the secret out of the address bar.
    await guest.page.goto(link);
    await expect(guest.page.getByTestId("file-row")).toHaveCount(1, { timeout: 30_000 });
    expect(new URL(guest.page.url()).hash).toBe("");
    const got = await download(guest.page, "hợp đồng.pdf", "received-contract.pdf");
    expect(sha256(got)).toBe(sha256(contract));

    // Neither device ever sent the secret, as text or as bytes.
    const secretText = fragment![1]!;
    const secretBytes = Buffer.from(secretText, "base64url");
    expect(sent.length).toBeGreaterThan(10);
    for (const piece of sent) {
      expect(piece.toString("latin1")).not.toContain(secretText);
      expect(piece.includes(secretBytes)).toBe(false);
    }

    await owner.context.close();
    await guest.context.close();
    await stranger.context.close();
  });
});

// The web view of an app (Zalo, Messenger) is a browser that may lack what the app does not give it.
test.describe("an app's web view", () => {
  test("sends and receives where the session's key cannot be stored", async ({ browser }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser);
    // What WebKit answers in an app that gives it no key to wrap stored keys with.
    for (const device of [sender, receiver]) {
      await device.context.addInitScript(() => {
        // eslint-disable-next-line @typescript-eslint/unbound-method -- called on a store below
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (value: { key?: unknown }, key?: IDBValidKey) {
          if (value.key instanceof CryptoKey) {
            throw new DOMException("The object can not be cloned.", "DataCloneError");
          }
          return put.call(this, value, key);
        };
      });
    }

    const photo = makeFile("anh-tu-zalo.bin", 200_000, "random");
    const { link } = await createSession(sender.page, { files: [photo] });
    // Its maker is still its owner.
    await expect(sender.page.getByRole("button", { name: "Destroy", exact: true })).toBeVisible();

    await receiver.page.goto(link);
    const got = await download(receiver.page, "anh-tu-zalo.bin", "received-anh-tu-zalo.bin");
    expect(sha256(got)).toBe(sha256(photo));

    await sender.context.close();
    await receiver.context.close();
  });

  test("says what to do where the app refuses the download", async ({ browser }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser, { acceptDownloads: false });
    // Several chunks: a file of one may be handed over whole before the refusal is known.
    const { link } = await createSession(sender.page, {
      files: [makeFile("bao-gia.bin", 30_000_000, "random")],
    });

    await receiver.page.goto(link);
    await receiver.page.getByRole("button", { name: "Download" }).click();
    await receiver.page.getByRole("button", { name: "I understand" }).click();
    await expect(
      receiver.page.locator('[data-testid="transfer"][data-state="failed"]'),
    ).toContainText("open it in Chrome or Safari", { timeout: 30_000 });

    await sender.context.close();
    await receiver.context.close();
  });
});

test.describe("the owner's control", () => {
  test("deleting the session ends it for everyone at once", async ({ browser }) => {
    const owner = await newDevice(browser);
    const member = await newDevice(browser);
    const { link } = await createSession(owner.page, {
      files: [makeFile("plan.txt", 4000, "text")],
    });
    await member.page.goto(link);
    await expect(member.page.getByTestId("file-row")).toHaveCount(1);
    // Only the owner can delete it.
    await expect(member.page.getByRole("button", { name: "Destroy", exact: true })).toHaveCount(0);

    await owner.page.getByRole("button", { name: "Destroy", exact: true }).click();
    await owner.page.getByRole("button", { name: "Destroy now" }).click();
    await expect(owner.page.getByText("This session has ended")).toBeVisible();
    // The member is told through the event stream, without reloading.
    await expect(member.page.getByText("This session has ended")).toBeVisible({ timeout: 15_000 });

    // The link no longer opens anything. A code without a session is answered
    // like a live one of any kind, so the page refuses, asks for a password, or
    // says the session opens only through its link.
    const late = await newDevice(browser);
    await late.page.goto(link);
    await expect(
      late.page.getByRole("alert").or(late.page.locator('input[name="password"]')),
    ).toBeVisible({ timeout: 30_000 });
    await expect(late.page.getByTestId("file-row")).toHaveCount(0);

    await owner.context.close();
    await member.context.close();
    await late.context.close();
  });

  test("lets the others only download and read, unless the sender allows changes", async ({
    browser,
  }) => {
    const owner = await newDevice(browser);
    const member = await newDevice(browser);
    const plan = makeFile("lich-trinh.txt", 3000, "text");
    const { link } = await createSession(owner.page, { text: "Hẹn 9 giờ", files: [plan] });
    await member.page.goto(link);
    await expect(member.page.getByTestId("file-row")).toHaveCount(1);

    // By default whoever enters takes what is there and changes nothing.
    await expect(member.page.getByTestId("read-only")).toBeVisible();
    await expect(member.page.getByTestId("file-input")).toHaveCount(0);
    const memberNote = member.page.getByTestId("note-text");
    await expect(memberNote).toHaveValue("Hẹn 9 giờ");
    await expect(memberNote).not.toBeEditable();
    const got = await download(member.page, "lich-trinh.txt", "member-lich-trinh.txt");
    expect(sha256(got)).toBe(sha256(plan));

    // The owner still adds files and writes.
    await expect(owner.page.getByTestId("read-only")).toHaveCount(0);
    await expect(owner.page.getByTestId("note-text")).toBeEditable();

    await owner.context.close();
    await member.context.close();
  });

  test("deletes the files ticked together, or every file, after asking", async ({ browser }) => {
    const owner = await newDevice(browser);
    const member = await newDevice(browser);
    const names = ["a-hop-dong.txt", "b-bao-gia.txt", "c-hoa-don.txt", "d-bien-ban.txt"];
    const { link } = await createSession(owner.page, {
      files: names.map((name) => makeFile(name, 2000, "text")),
    });
    await member.page.goto(link);
    await expect(member.page.getByTestId("file-row")).toHaveCount(4);
    // A device that may delete nothing gets no boxes and no delete buttons.
    await expect(member.page.getByTestId("selection-bar")).toHaveCount(0);
    await expect(member.page.getByTestId("file-tick")).toHaveCount(0);
    await expect(member.page.getByRole("button", { name: "Delete", exact: true })).toHaveCount(0);

    const rows = owner.page.getByTestId("file-row");
    const row = (name: string) => rows.filter({ hasText: name });
    await row("a-hop-dong.txt").getByTestId("file-tick").check();
    await row("c-hoa-don.txt").getByTestId("file-tick").check();
    // The box over the list shows that some are ticked, not all.
    const tickAll = owner.page.getByTestId("tick-all");
    expect(await tickAll.evaluate((box: HTMLInputElement) => box.indeterminate)).toBe(true);
    await owner.page.getByRole("button", { name: "Delete selected (2)" }).click();
    const dialog = owner.page.locator("dialog[open]");
    await expect(dialog).toContainText("Delete the selected files?");
    await expect(dialog).toContainText("2 selected");
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(rows).toHaveCount(2);
    await expect(row("b-bao-gia.txt")).toHaveCount(1);
    await expect(row("d-bien-ban.txt")).toHaveCount(1);
    // The other device is told through the event stream.
    await expect(member.page.getByTestId("file-row")).toHaveCount(2, { timeout: 15_000 });

    await tickAll.check();
    await owner.page.getByRole("button", { name: "Delete all (2)" }).click();
    await expect(dialog).toContainText("Delete every file in this session?");
    await dialog.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(rows).toHaveCount(0);
    await expect(owner.page.getByText("No files yet.")).toBeVisible();
    await expect(member.page.getByTestId("file-row")).toHaveCount(0, { timeout: 15_000 });

    await owner.context.close();
    await member.context.close();
  });

  test("keeps the session at 85% of the window's height, its file list scrolling inside", async ({
    browser,
  }) => {
    const owner = await newDevice(browser);
    await owner.page.setViewportSize({ width: 1440, height: 760 });
    const files = Array.from({ length: 8 }, (_, index) =>
      makeFile(`ghi-chu-${index + 1}.txt`, 1500, "text"),
    );
    await createSession(owner.page, { files });
    const sheet = owner.page.locator(".sheet-work");
    const list = owner.page.locator(".ws-list");
    const overflows = () => list.evaluate((element) => element.scrollHeight > element.clientHeight);

    expect((await sheet.boundingBox())!.height / 760).toBeCloseTo(0.85, 2);
    expect(await overflows()).toBe(true);
    // The text fills its column, down to the foot of the list beside it.
    const pad = (await owner.page.getByTestId("note-text").boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(pad.y + pad.height).toBeGreaterThan(listBox.y + listBox.height - 80);

    // On a phone the sheet starts that tall and grows with what it holds.
    await owner.page.setViewportSize({ width: 390, height: 760 });
    expect((await sheet.boundingBox())!.height).toBeGreaterThan(760 * 0.85);
    expect(await overflows()).toBe(false);

    await owner.context.close();
  });

  test("leaves the list of files in sight while more are sent", async ({ browser }) => {
    const owner = await newDevice(browser);
    const files = Array.from({ length: 6 }, (_, index) =>
      makeFile(`hop-dong-${index + 1}.txt`, 1500, "text"),
    );
    await createSession(owner.page, { files });
    // One more, which does not get through.
    await owner.page.route("**/chunks/*", (route) => route.abort("failed"));
    await owner.page
      .getByTestId("file-input")
      .setInputFiles([makeFile("bao-gia.txt", 1500, "text")]);
    const moving = owner.page.locator(".ws-moving");
    await expect(moving.getByText("bao-gia.txt")).toBeVisible();

    // Under the list, and not over it.
    const list = (await owner.page.locator(".ws-list").boundingBox())!;
    expect((await moving.boundingBox())!.y).toBeGreaterThanOrEqual(list.y + list.height);

    // On a phone it stays at the foot of the window, and takes little of it.
    await owner.page.setViewportSize({ width: 390, height: 760 });
    await expect(moving).toBeInViewport({ ratio: 1 });
    expect((await moving.boundingBox())!.height).toBeLessThan(760 / 4);

    await owner.context.close();
  });

  test("shows all of a file on its way on a small phone", async ({ browser }) => {
    const owner = await newDevice(browser);
    const { page } = owner;
    await page.setViewportSize({ width: 360, height: 640 });
    await createSession(page, { files: [makeFile("hop-dong.txt", 1500, "text")] });
    // The next file stays on its way.
    await page.route("**/chunks/*", () => undefined);
    await page
      .getByTestId("file-input")
      .setInputFiles([makeFile("bao-gia-thang-12.txt", 1500, "text")]);
    const row = page.getByTestId("transfer").filter({ hasText: "bao-gia-thang-12.txt" });
    const name = row.getByText("bao-gia-thang-12.txt");
    const bar = row.getByRole("progressbar");
    const button = (label: string) => row.getByRole("button", { name: label });

    await expect(row).toHaveAttribute("data-state", "running");
    for (const part of [name, row.getByText("Uploading"), bar, button("Cancel")]) {
      await expect(part).toBeInViewport({ ratio: 1 });
    }

    // Once it has stopped: why, and how to go on, too.
    await button("Cancel").click();
    await expect(row).toHaveAttribute("data-state", "cancelled");
    await page.unroute("**/chunks/*");
    await page.route("**/chunks/*", (route) => route.fulfill({ status: 403 }));
    await button("Resume").click();
    await expect(row).toHaveAttribute("data-state", "failed");
    const why = row.getByText("Something went wrong.");
    for (const part of [name, row.getByText("Failed"), bar, why, button("Resume")]) {
      await expect(part).toBeInViewport({ ratio: 1 });
    }
    expect(await name.evaluate((text) => text.scrollWidth <= text.clientWidth)).toBe(true);
    // What the dog says would be over it.
    await expect(page.locator(".dog-talk")).toHaveCSS("visibility", "hidden");

    await owner.context.close();
  });
});

test.describe("the rest of the app", () => {
  test("takes an abuse report and shows the policies", async ({ page }) => {
    await page.goto("/en");
    await page.getByRole("button", { name: "Report abuse" }).click();
    await page.locator('input[name="report-code"]').fill("12345678");
    await page
      .locator('textarea[name="report-details"]')
      .fill("A file in this session is a trojan.");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.getByText("The report was received")).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();

    await page.getByRole("link", { name: "Privacy" }).click();
    await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();
    await expect(page.getByText("What the service cannot see")).toBeVisible();
  });

  test("speaks Vietnamese when asked", async ({ page }) => {
    await page.goto("/en");
    await page.getByRole("button", { name: "VI" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("mã 8 số");
    await expect(page.getByRole("button", { name: "Gửi", exact: true })).toBeVisible();
    // The policies too.
    await page.getByRole("link", { name: "Quy định sử dụng" }).click();
    await expect(page.getByRole("heading", { name: "Quy định sử dụng" })).toBeVisible();
    await expect(page.getByText("phần mềm độc hại", { exact: true })).toBeVisible();
  });

  test("applies a strict content security policy to the app", async ({ page }) => {
    const response = await page.goto("/en");
    const policy = response!.headers()["content-security-policy"] ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'");
    expect(policy).not.toContain("unsafe-inline");
    const violations: string[] = [];
    page.on("console", (message) => {
      if (message.text().includes("Content Security Policy")) violations.push(message.text());
    });
    await page.reload();
    await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
    expect(violations).toEqual([]);

    // The typefaces come from this origin, so the same policy lets them load.
    const faces = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].map((face) => ({ family: face.family, status: face.status }));
    });
    expect(faces.some((face) => face.family.includes("Archivo") && face.status === "loaded")).toBe(
      true,
    );
    expect(faces.filter((face) => face.status === "error")).toEqual([]);
  });

  test("forbids the network in front of it from rewriting its pages", async ({ request }) => {
    // An edge that adds a script (an analytics beacon, say) would change what the build produced.
    for (const path of ["/", "/en", "/s/12345678", "/policy/privacy"]) {
      const response = await request.get(path);
      expect(response.headers()["cache-control"], path).toContain("no-transform");
    }
    // Scripts are left alone, so they can still be compressed on the way.
    const page = await (await request.get("/")).text();
    const script = /src="(\/assets\/[^"]+\.js)"/.exec(page)?.[1];
    expect(script).toBeTruthy();
    const scriptCaching = (await request.get(script!)).headers()["cache-control"] ?? "";
    expect(scriptCaching).not.toContain("no-transform");
  });

  test("never serves the bot-check page on its own origin", async ({ request }) => {
    // The page that runs the widget lives on an origin of its own (apps/check).
    // Here its old addresses lead to the app, under the app's strict policy.
    for (const path of ["/check", "/check.html"]) {
      const response = await request.get(path);
      const policy = response.headers()["content-security-policy"] ?? "";
      expect(policy, path).not.toContain("challenges.cloudflare.com/");
      expect(policy, path).toContain("script-src 'self' 'wasm-unsafe-eval'");
      expect(await response.text(), path).not.toContain("onesend-site-key");
    }
  });
});
