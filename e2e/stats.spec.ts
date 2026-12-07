import { expect, test } from "@playwright/test";

/**
 * The visit counter in every page's footer: open pages, browsers today, and
 * the total. It talks only to this origin and keeps the numbers current.
 */
test.describe("the visit counter", () => {
  test("shows the numbers, and another open page raises the online count", async ({ browser }) => {
    const first = await browser.newPage();
    // Everything the page asks for comes from this origin (the tests serve it on localhost).
    const outside: string[] = [];
    first.on("request", (request) => {
      const url = new URL(request.url());
      if (/^https?:$/.test(url.protocol) && url.hostname !== "localhost") outside.push(url.href);
    });
    await first.goto("/en");
    const counter = first.getByTestId("live-count");
    await expect(counter).toContainText(/Online now\s*\d/);
    await expect(counter).toContainText(/Today\s*\d/);
    await expect(counter).toContainText(/Total\s*\d/);
    const online = async () =>
      Number((await counter.innerText()).match(/ONLINE NOW\s*([\d,]+)/i)![1]!.replaceAll(",", ""));
    const before = await online();

    // Another browser opens the site; within the counter's broadcast delay the first page hears it.
    const context = await browser.newContext();
    const second = await context.newPage();
    await second.goto("/");
    await expect(second.getByTestId("live-count")).toContainText(/Đang online\s*\d/);
    await expect.poll(online, { timeout: 15_000 }).toBeGreaterThan(before);

    // It leaves; the count falls back.
    await context.close();
    await expect.poll(online, { timeout: 15_000 }).toBe(before);
    expect(outside).toEqual([]);
    await first.close();
  });
});
