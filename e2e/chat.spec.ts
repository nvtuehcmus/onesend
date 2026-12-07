import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { CHAT_PORT } from "../playwright.config";
import { createSession, makeFile, newDevice, watchRequests } from "./helpers";

/** The chat's own origin. */
const CHAT = `http://localhost:${CHAT_PORT}`;

/** Stands in for the chat's page, which is StepX's to fill: it says what that page says to the app (apps/web/src/chat/protocol.ts). */
const PAGE = `<!doctype html>
<p>Hello from the chat</p>
<button type="button">Leave</button>
<script>
  const tell = (message) => parent.postMessage(message, "*");
  addEventListener("message", () => tell("onesend-chat-opened"));
  document.querySelector("button").onclick = () => tell("onesend-chat-closed");
  tell("onesend-chat-opened");
</script>`;

/** Answers with that page, once it is time, and lists what it was asked for. */
async function standIn(context: BrowserContext, when?: Promise<void>): Promise<string[]> {
  const asked: string[] = [];
  await context.route(`${CHAT}/**`, async (route) => {
    asked.push(new URL(route.request().url()).pathname);
    await when;
    await route.fulfill({ contentType: "text/html", body: PAGE });
  });
  return asked;
}

test.describe("the puppy in the corner", () => {
  test("says hello, and opens the chat, of which nothing is loaded until it is pressed", async ({
    browser,
  }) => {
    const { context, page } = await newDevice(browser);
    const asked = await standIn(context);
    const watch = await watchRequests(page);
    await page.goto("/en");

    const dog = page.getByTestId("chat-dog");
    await expect(dog).toBeVisible();
    await expect(dog).toHaveAccessibleName("Chat with Cún Nâu");
    const said = page.locator(".dog-said");
    await expect(said.filter({ hasText: /\w/ }).first()).toBeVisible();
    expect(asked).toEqual([]);

    // Pressed, it shows the chat's own page, and from then on the chat speaks for it.
    await dog.click();
    const chat = page.getByRole("dialog", { name: "Chat with Cún Nâu" });
    const inside = chat.frameLocator("iframe");
    await expect(inside.getByText("Hello from the chat")).toBeVisible();
    await expect(dog).toHaveAttribute("aria-expanded", "true");
    await expect(dog).toHaveAccessibleName("Close the chat");
    await expect(said).toHaveCount(0);
    expect(asked).toEqual(["/"]);

    // Closed from within, once it has grown to its size, the chat goes back into the puppy, and the keyboard with it.
    await chat.evaluate((panel) =>
      Promise.all(panel.getAnimations().map((growing) => growing.finished)),
    );
    await inside.getByRole("button", { name: "Leave" }).click();
    await expect(chat).toBeHidden();
    await expect(dog).toBeFocused();
    await expect(dog).toHaveAttribute("aria-expanded", "false");

    // Opened again it is the same page, where the conversation was left.
    await dog.click();
    await expect(inside.getByText("Hello from the chat")).toBeVisible();
    await dog.click();
    await expect(chat).toBeHidden();
    expect(asked).toEqual(["/"]);
    expect(watch.outside).toEqual([]);
    expect(await watch.violations()).toEqual([]);
    await context.close();
  });

  test("runs until the chat comes", async ({ browser }) => {
    const { context, page } = await newDevice(browser);
    let come = () => {};
    await standIn(context, new Promise((resolve) => (come = resolve)));
    await page.goto("/en");
    await page.getByTestId("chat-dog").click();

    const chat = page.getByRole("dialog", { name: "Chat with Cún Nâu" });
    const running = chat.locator(".dog-running");
    await expect(chat.getByRole("status")).toHaveText("Cún Nâu is on its way…");
    await expect(running).toBeInViewport({ ratio: 1 });
    const moving = () => running.evaluate((dog) => dog.getAnimations({ subtree: true }).length > 0);
    expect(await moving()).toBe(true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(moving).toBe(false);

    come();
    await expect(chat.frameLocator("iframe").getByText("Hello from the chat")).toBeVisible();
    await expect(running).toHaveCount(0);
    await context.close();
  });

  test("sits clear of the button that copies a session's text", async ({ browser }) => {
    const { context, page } = await newDevice(browser);
    await page.setViewportSize({ width: 1366, height: 768 });
    await createSession(page, { text: "Good morning" });
    const copy = page.getByRole("button", { name: "Copy all" });
    for (const [width, height] of [
      [1366, 768],
      [1024, 1366],
      [390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await copy.scrollIntoViewIfNeeded();
      const button = (await copy.boundingBox())!;
      const dog = (await page.getByTestId("chat-dog").boundingBox())!;
      expect(button.x + button.width, `at ${width} × ${height}`).toBeLessThan(dog.x);
    }
    await context.close();
  });

  test("sits clear of the buttons of what is being sent", async ({ browser }) => {
    const { context, page } = await newDevice(browser);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await createSession(page, { text: "Good morning" });
    // A file that does not get through can be gone on with, or left.
    await page.route("**/chunks/*", (route) => route.abort("failed"));
    await page.getByTestId("file-input").setInputFiles([makeFile("bao-gia.txt", 1500, "text")]);
    const buttons = page.locator(".ws-moving button");
    await expect(buttons).not.toHaveCount(0);
    const dog = page.getByTestId("chat-dog");
    await expect(dog).toBeVisible();
    for (const [width, height] of [
      [1279, 800],
      [1024, 768],
      [768, 1024],
      [390, 844],
      [360, 640],
    ] as const) {
      await page.setViewportSize({ width, height });
      const right = await buttons.evaluateAll((all) =>
        Math.max(...all.map((button) => button.getBoundingClientRect().right)),
      );
      expect(right, `at ${width} × ${height}`).toBeLessThan((await dog.boundingBox())!.x);
    }
    await context.close();
  });

  test("leaves the foot of the page at its foot, and sits on none of its links", async ({
    browser,
  }) => {
    const { context, page } = await newDevice(browser);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/en");
    const dog = page.getByTestId("chat-dog");
    await expect(dog).toBeVisible();
    for (const [width, height] of [
      [1920, 1080],
      [1280, 800],
      [1200, 800],
      [1024, 768],
      [768, 1024],
      [390, 844],
      [360, 640],
      [844, 390],
    ] as const) {
      await page.setViewportSize({ width, height });
      // The two meet where the page ends.
      const foot = await page.locator("footer").evaluate(
        (footer, sits) => {
          scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
          const box = (part: Element) => part.getBoundingClientRect();
          const ends = document.documentElement.scrollHeight - scrollY;
          return {
            over: box(footer.firstElementChild!).top - box(footer).top,
            under: ends - box(footer.lastElementChild!).bottom,
            covered: [...footer.querySelectorAll("a, button")]
              .filter((link) => {
                const { left, right, top, bottom } = box(link);
                const beside = right <= sits.x || left >= sits.x + sits.width;
                const clear = bottom <= sits.y || top >= sits.y + sits.height;
                return !beside && !clear;
              })
              .map((link) => link.textContent),
          };
        },
        (await dog.boundingBox())!,
      );
      // No more room under what it says than over it: none is kept free for the dog.
      expect(foot.under, `at ${width} × ${height}`).toBeLessThanOrEqual(foot.over);
      expect(foot.covered, `at ${width} × ${height}`).toEqual([]);
    }
    await context.close();
  });

  test("only says hello where less motion is wanted", async ({ browser }) => {
    const { context, page } = await newDevice(browser);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/en");
    await expect(page.locator(".dog-said").filter({ hasText: /\w/ }).first()).toBeVisible();
    const moving = () =>
      page.evaluate(
        () =>
          document
            .querySelector(".dog-corner")!
            .getAnimations({ subtree: true })
            .filter((animation) => animation.playState === "running").length,
      );
    expect(await moving()).toBe(0);
    await context.close();
  });
});

/**
 * Stands in for StepX's script: a chat in a shadow root, drawn anew each time
 * it is opened, in which Cún Nâu answers whoever wants to pay with a pay link.
 */
function stepx(app: string): string {
  return `window.initChatbotWidget = () => {
    const widget = document.body.appendChild(document.createElement("div"));
    const chat = widget.attachShadow({ mode: "open" });
    const trigger = document.getElementById("stepx-chat-trigger");
    const answers = [];
    trigger.onclick = () => {
      const opens = trigger.getAttribute("aria-expanded") === "false";
      trigger.setAttribute("aria-expanded", opens);
      chat.innerHTML = opens
        ? '<section style="height: 60vh; padding: 16px; overflow-y: auto"></section>' +
          '<button value="plus">Buy Plus</button> <button value="gift">Feed you</button> <button>Leave</button>'
        : "";
      if (!opens) return;
      const [list, buy, feed, leave] = chat.children;
      const answer = (what) => {
        list.insertAdjacentHTML("beforeend", '<div><p>Woof! <a target="_blank" href="${app}/pay#' +
          what + '=SX7K2M9QH4">Here you go</a></p></div>');
        list.scrollTop = list.scrollHeight;
      };
      answers.forEach(answer);
      buy.onclick = feed.onclick = ({ target }) => {
        answers.push(target.value);
        answer(target.value);
      };
      leave.onclick = trigger.onclick;
    };
    trigger.setAttribute("aria-expanded", "false");
  };`;
}

/** Opens the chat's own page, as its Worker serves it (apps/chat). */
async function openChat(context: BrowserContext, page: Page, app: string) {
  await context.route("https://stepx.example/chat.js", (route) =>
    route.fulfill({ contentType: "text/javascript", body: stepx(app) }),
  );
  await page.goto("/en");
  await page.getByTestId("chat-dog").click();
  const panel = page.getByRole("dialog", { name: "Chat with Cún Nâu" });
  const chat = panel.frameLocator("iframe");
  // It grows to its size as it opens: a press before then would miss.
  await expect(chat.getByRole("button", { name: "Leave" })).toBeVisible();
  await panel.evaluate((opened) =>
    Promise.all(opened.getAnimations().map((growing) => growing.finished)),
  );
  return { panel, chat, pay: chat.frameLocator("iframe") };
}

/** Presses a button until what it leads to is there: in Chromium a press misses a frame that is just being made taller. */
async function press(button: Locator, next: Locator): Promise<void> {
  await expect(async () => {
    if (!(await next.isVisible())) await button.click({ timeout: 1_000 });
    await expect(next).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

/** The payments here are simulated, with no bank account to give to: this is one. */
async function takeGifts(context: BrowserContext): Promise<void> {
  await context.route("**/api/config", async (route) => {
    const response = await route.fetch();
    const config = (await response.json()) as { data: { sponsorship: object } };
    const donation = {
      bankName: "MB",
      bankBin: "970422",
      accountNumber: "0123456789",
      accountName: "NGUYEN VAN A",
      memo: "NUOI CUN NAU",
    };
    config.data.sponsorship = { ...config.data.sponsorship, donation };
    await route.fulfill({ response, json: config });
  });
}

test.describe("paying in the chat", () => {
  test("buys the plan under Cún Nâu's message, for the conversation it is in", async ({
    browser,
    browserName,
    baseURL,
  }) => {
    const { context, page } = await newDevice(browser);
    // Without a window, Chromium lets no page copy anything unless told to.
    if (browserName === "chromium") await context.grantPermissions(["clipboard-write"]);
    const watch = await watchRequests(page);
    const { panel, chat, pay } = await openChat(context, page, baseURL!);

    await chat.getByRole("button", { name: "Buy Plus" }).click();
    await expect(pay.getByRole("heading")).toHaveText("Plus");
    await pay.getByLabel("Keep files for").press("Home");
    const ordered = page.waitForRequest("**/api/orders");
    const confirm = pay.getByRole("button", { name: "Simulate payment" });
    await press(pay.getByRole("button", { name: "Buy · ₫15,000" }), confirm);
    expect((await ordered).postDataJSON()).toMatchObject({ days: 1, chatRef: "SX7K2M9QH4" });
    const key = pay.getByTestId("pass-key");
    await press(confirm, key);

    // The key is there to copy, and the plan is on in the page around the chat. No tab was opened.
    await expect(key).toHaveText(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){4}$/);
    await press(
      pay.getByRole("button", { name: "Copy" }),
      pay.getByRole("button", { name: "Copied" }),
    );
    await expect(page.getByTestId("upgrade-button")).toContainText("Plus");
    expect(context.pages()).toHaveLength(1);

    // Opened again, the chat has the plan that was bought where it was bought.
    await chat.getByRole("button", { name: "Leave" }).click();
    await expect(panel).toBeHidden();
    await page.getByTestId("chat-dog").click();
    await expect(pay.getByRole("button", { name: "Buy another key" })).toBeVisible();
    expect(await watch.violations()).toEqual([]);
    await context.close();
  });

  test("is at the last link, with the conversation in what is transferred", async ({
    browser,
    baseURL,
  }) => {
    const { context, page } = await newDevice(browser);
    await takeGifts(context);
    const { chat, pay } = await openChat(context, page, baseURL!);
    await chat.getByRole("button", { name: "Buy Plus" }).click();
    await expect(pay.getByRole("heading")).toHaveText("Plus");
    await chat.getByRole("button", { name: "Feed you" }).click();
    await expect(pay.getByRole("heading")).toHaveText("Give Cún Nâu a spoon of kibble");
    await expect(pay.getByTestId("pay-memo")).toHaveText("NUOI CUN NAU SX7K2M9QH4");
    await expect(chat.locator("iframe")).toHaveCount(1);
    // The chat shows the whole of it.
    await expect(chat.locator("iframe")).toBeInViewport({ ratio: 1 });

    // The link leads to it as well, in a tab of its own.
    const opened = context.waitForEvent("page");
    await chat.getByRole("link", { name: "Here you go" }).last().click();
    const tab = await opened;
    await expect(tab.getByTestId("pay-memo")).toHaveText("NUOI CUN NAU SX7K2M9QH4");
    await expect(tab.getByTestId("upgrade-button")).toBeVisible();
    await context.close();
  });

  test("fits a small phone", async ({ browser, baseURL }) => {
    const { context, page } = await newDevice(browser, { hasTouch: true });
    await page.setViewportSize({ width: 320, height: 568 });
    const { chat, pay } = await openChat(context, page, baseURL!);
    await chat.getByRole("button", { name: "Buy Plus" }).click();

    // What was said last is in sight, down to its end, and nothing of it is cut off.
    await expect(pay.getByRole("button", { name: "Buy · ₫72,000" })).toBeInViewport({ ratio: 1 });
    const cut = await pay.locator(".sheet").evaluate((sheet) => ({
      below: document.documentElement.scrollHeight - window.innerHeight,
      right: sheet.scrollWidth - sheet.clientWidth,
    }));
    expect(cut).toEqual({ below: 0, right: 0 });
    await context.close();
  });
});
