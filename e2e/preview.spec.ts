import { copyFileSync } from "node:fs";

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { createSession, makeFile, newDevice, sha256, tmpPath, watchRequests } from "./helpers";
import type { Colour } from "./samples";
import { CLIP, makeImage, makePdf, makeSound, SOUND_BYTES_PER_SECOND } from "./samples";

const MiB = 1024 * 1024;

const SEA: Colour = [30, 90, 200];
const HILL: Colour = [40, 140, 60];

function row(page: Page, name: string): Locator {
  return page.getByTestId("file-row").filter({ hasText: name });
}

/** The size an image has loaded at; zero until it has. */
function loadedSize(image: Locator): Promise<readonly [width: number, height: number]> {
  return image.evaluate(
    (element: HTMLImageElement) => [element.naturalWidth, element.naturalHeight] as const,
  );
}

/** The colour in the middle of an image. */
function colourOf(image: Locator): Promise<number[]> {
  return image.evaluate((element: HTMLImageElement) => {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    const drawing = canvas.getContext("2d")!;
    const { naturalWidth, naturalHeight } = element;
    drawing.drawImage(element, naturalWidth / 2, naturalHeight / 2, 1, 1, 0, 0, 1, 1);
    return [...drawing.getImageData(0, 0, 1, 1).data.subarray(0, 3)];
  });
}

/** Within what a JPEG does to a colour. */
function expectColour(seen: number[], colour: Colour): void {
  for (const [index, value] of colour.entries()) {
    expect(Math.abs(seen[index]! - value), `${seen.join()} for ${colour.join()}`).toBeLessThan(8);
  }
}

/** The parts of files a page fetches from now on, by their place in the file. */
function watchParts(page: Page): number[] {
  const parts: number[] = [];
  page.on("request", (request) => {
    const part = /\/chunks\/(\d+)$/.exec(new URL(request.url()).pathname);
    if (part) parts.push(Number(part[1]));
  });
  return parts;
}

/** Opens a file of somebody else's in the viewer: the notice about such files comes first. */
async function view(page: Page, name: string): Promise<Locator> {
  await page.getByRole("button", { name: `View ${name}` }).click();
  await page.getByRole("button", { name: "I understand" }).click();
  const viewer = page.getByTestId("viewer");
  await expect(viewer).toBeVisible();
  return viewer;
}

/** Waits until the viewer's player plays, pressing its button where the browser waits for that. */
async function plays(viewer: Locator, length: string): Promise<void> {
  const time = viewer.getByTestId("player-time");
  await expect(time).toContainText(` / ${length}`, { timeout: 30_000 });
  const start = viewer.getByRole("button", { name: "Play", exact: true });
  if (await start.isVisible()) await start.click();
  await expect(time).not.toContainText("0:00 / ", { timeout: 30_000 });
}

test.describe("the pictures of a session's files", () => {
  test("show to whoever enters without fetching a file, and reach the server sealed", async ({
    browser,
  }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser);
    const sealed: Buffer[] = [];
    sender.page.on("request", (request) => {
      if (request.method() === "PUT" && request.url().endsWith("/thumb")) {
        sealed.push(request.postDataBuffer() ?? Buffer.alloc(0));
      }
    });
    const clip = tmpPath("canh-bien.mp4");
    copyFileSync(CLIP, clip);
    const { link } = await createSession(sender.page, {
      endToEnd: true,
      files: [
        makeImage("bien.png", 900, 600, SEA),
        clip,
        makePdf("hop-dong.pdf", ["Page one", "Page two"]),
        makeFile("ghi-chu.txt", 2000, "text"),
      ],
    });
    // Whoever sent them sees them too.
    await expect(sender.page.getByTestId("file-row").locator("img")).toHaveCount(3, {
      timeout: 30_000,
    });

    const parts = watchParts(receiver.page);
    await receiver.page.goto(link);
    const photo = row(receiver.page, "bien.png").locator("img");
    await expect.poll(() => loadedSize(photo), { timeout: 30_000 }).toEqual([320, 213]);
    expectColour(await colourOf(photo), SEA);
    const film = row(receiver.page, "canh-bien.mp4").locator("img");
    await expect.poll(() => loadedSize(film)).toEqual([320, 180]);
    const contract = row(receiver.page, "hop-dong.pdf").locator("img");
    await expect.poll(async () => (await loadedSize(contract))[1]).toBe(320);
    // Text has no picture: its kind is printed in its place.
    await expect(row(receiver.page, "ghi-chu.txt").locator("img")).toHaveCount(0);
    await expect(row(receiver.page, "ghi-chu.txt")).toContainText("TXT");
    expect(parts).toEqual([]);

    // A version byte, then nothing but noise, of a size that tells little.
    expect(sealed).toHaveLength(3);
    for (const body of sealed) {
      expect(body[0]).toBe(1);
      expect((body.length - 1 - 12 - 16) % 4096).toBe(0);
      expect(body.includes("JFIF")).toBe(false);
    }
    await sender.context.close();
    await receiver.context.close();
  });
});

test.describe("a file shown in the page", () => {
  test("is seen as it was sent, with the images beside it one key away", async ({ browser }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser);
    const watch = await watchRequests(receiver.page);
    const sea = makeImage("bien.png", 900, 600, SEA);
    const { link } = await createSession(sender.page, {
      files: [sea, makeFile("ghi-chu.txt", 2000, "text"), makeImage("doi-che.png", 600, 900, HILL)],
    });
    await receiver.page.goto(link);
    await expect(receiver.page.getByTestId("file-row")).toHaveCount(3);
    // Only what a browser can show is offered.
    await expect(receiver.page.getByRole("button", { name: "View ghi-chu.txt" })).toHaveCount(0);

    const viewer = await view(receiver.page, "bien.png");
    const image = viewer.locator("img");
    await expect.poll(() => loadedSize(image), { timeout: 30_000 }).toEqual([900, 600]);
    await expect(viewer).toContainText("bien.png");
    await expect(viewer).toContainText("image 1 / 2");

    await receiver.page.keyboard.press("ArrowRight");
    await expect(viewer).toContainText("image 2 / 2");
    await expect.poll(() => loadedSize(image), { timeout: 30_000 }).toEqual([600, 900]);
    expectColour(await colourOf(image), HILL);

    // Back to the first, which is saved from there.
    await receiver.page.keyboard.press("ArrowLeft");
    await expect(viewer).toContainText("image 1 / 2");
    const started = receiver.page.waitForEvent("download");
    await viewer.getByRole("button", { name: "Download", exact: true }).click();
    const saved = tmpPath("bien-received.png");
    await (await started).saveAs(saved);
    expect(sha256(saved)).toBe(sha256(sea));

    await receiver.page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);

    // Its picture in the list opens it as well.
    await row(receiver.page, "doi-che.png").locator("img").click();
    await expect(viewer).toContainText("image 2 / 2");
    await receiver.page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    expect(watch.outside).toEqual([]);
    expect(await watch.violations()).toEqual([]);

    // On the device that sent it, it is not fetched at all.
    const parts = watchParts(sender.page);
    await sender.page.getByRole("button", { name: "View bien.png" }).click();
    const own = sender.page.getByTestId("viewer").locator("img");
    await expect.poll(() => loadedSize(own), { timeout: 30_000 }).toEqual([900, 600]);
    expect(parts).toEqual([]);
    await sender.context.close();
    await receiver.context.close();
  });

  test("can be downloaded when it is not what its name says", async ({ browser }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser);
    const fake = makeFile("khong-phai-anh.png", 2000, "text");
    const { link } = await createSession(sender.page, { files: [fake] });
    await receiver.page.goto(link);
    const viewer = await view(receiver.page, "khong-phai-anh.png");
    await expect(viewer.getByRole("alert")).toContainText("cannot show this file");
    const started = receiver.page.waitForEvent("download");
    await viewer.getByRole("alert").getByRole("button", { name: "Download" }).click();
    const saved = tmpPath("khong-phai-anh-received.png");
    await (await started).saveAs(saved);
    expect(sha256(saved)).toBe(sha256(fake));
    await sender.context.close();
    await receiver.context.close();
  });

  test("plays a video, with controls that go when nothing is done", async ({ browser }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser, { hasTouch: true });
    const watch = await watchRequests(receiver.page);
    const clip = tmpPath("canh-bien.mp4");
    copyFileSync(CLIP, clip);
    const { link } = await createSession(sender.page, { files: [clip] });
    await receiver.page.goto(link);
    const viewer = await view(receiver.page, "canh-bien.mp4");
    await plays(viewer, "0:04");
    expect(await watch.violations()).toEqual([]);

    // Over and over, so that it does not end before the test does.
    const video = viewer.frameLocator("iframe").locator("video");
    await video.evaluate((element: HTMLVideoElement) => {
      element.loop = true;
    });
    const player = viewer.getByTestId("player");
    await expect(player).toHaveAttribute("data-idle", "true", { timeout: 10_000 });
    // A first touch brings them back and does nothing else.
    await player.tap();
    await expect(player).toHaveAttribute("data-idle", "false");
    await expect(player).toHaveAttribute("data-paused", "false");
    await player.tap();
    await expect(player).toHaveAttribute("data-paused", "true");
    await sender.context.close();
    await receiver.context.close();
  });

  test("plays a sound from any part of it, fetching no more than it plays", async ({ browser }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser);
    // Ten parts of 8 MiB, close to eight minutes.
    const bytes = 80 * MiB;
    const seconds = Math.floor((bytes - 44) / SOUND_BYTES_PER_SECOND);
    const length = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
    const { link } = await createSession(sender.page, { files: [makeSound("hop.wav", bytes)] });

    const parts = watchParts(receiver.page);
    await receiver.page.goto(link);
    const viewer = await view(receiver.page, "hop.wav");
    await plays(viewer, length);
    expect(parts).toContain(0);

    // There is nothing behind the controls to see: they stay.
    await receiver.page.waitForTimeout(3_500);
    await expect(viewer.getByTestId("player")).toHaveAttribute("data-idle", "false");

    // A quarter into it.
    const time = viewer.getByTestId("player-time");
    const slider = viewer.getByRole("slider", { name: "Where it plays" });
    const { width, height } = (await slider.boundingBox())!;
    await slider.click({ position: { x: width / 4, y: height / 2 } });
    await expect(time).toHaveText(/^(1:5|2:0)\d \/ /);

    // Its last five seconds, without the parts before them.
    await slider.press("End");
    await expect(time).toHaveText(`${length} / ${length}`);
    await slider.press("ArrowLeft");
    await expect(time).not.toHaveText(`${length} / ${length}`);
    const start = viewer.getByRole("button", { name: "Play", exact: true });
    if (await start.isVisible()) await start.click();
    await expect(time).toHaveText(`${length} / ${length}`, { timeout: 30_000 });
    expect(parts).toContain(9);
    expect(parts).not.toContain(7);
    await sender.context.close();
    await receiver.context.close();
  });

  test("shows a PDF in a frame of another origin, which is given that PDF alone", async ({
    browser,
  }) => {
    const sender = await newDevice(browser);
    const receiver = await newDevice(browser);
    const watch = await watchRequests(receiver.page);
    const { link } = await createSession(sender.page, {
      files: [makePdf("hop-dong.pdf", ["Page one", "Page two"])],
    });
    await receiver.page.goto(link);
    const viewer = await view(receiver.page, "hop-dong.pdf");
    const frame = viewer.frameLocator("iframe");
    await expect(frame.getByText("Page one")).toBeVisible({ timeout: 30_000 });
    await expect(viewer).toContainText("page 1 / 2");

    // Nothing of the app is in reach there: it is another origin, with a policy of its own.
    const inside = receiver.page.frames().find((other) => other !== receiver.page.mainFrame())!;
    expect(new URL(inside.url()).origin).not.toBe(new URL(receiver.page.url()).origin);
    expect(await inside.evaluate(() => document.cookie + Object.keys(localStorage).join())).toBe(
      "",
    );
    const app = new URL("/api/config", receiver.page.url()).href;
    const reach = await inside.evaluate(async (address) => {
      try {
        await fetch(address, { mode: "no-cors" });
        return "reached";
      } catch {
        return "refused";
      }
    }, app);
    expect(reach).toBe("refused");

    await viewer.getByRole("button", { name: "Zoom in" }).click();
    await expect(viewer.getByRole("button", { name: "Fit the window" })).toHaveText("125%");
    // Escape closes it, also while the frame has the keyboard.
    await frame.getByText("Page one").click();
    await receiver.page.keyboard.press("Escape");
    await expect(viewer).toHaveCount(0);
    expect(watch.outside).toEqual([]);
    expect(await watch.violations()).toEqual([]);
    await sender.context.close();
    await receiver.context.close();
  });
});
