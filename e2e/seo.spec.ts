import { expect, test } from "@playwright/test";

test.describe("what search engines and link previews see", () => {
  test("each public page arrives as HTML in its own language, naming its versions", async ({
    request,
  }) => {
    const pages = [
      { path: "/", lang: "vi", heading: "Gửi file giữa các máy bằng mã 8 số", image: "/og-vi.png" },
      {
        path: "/en",
        lang: "en",
        heading: "Send files between devices with an 8-digit code",
        image: "/og-en.png",
      },
      { path: "/policy/terms", lang: "vi", heading: "Điều khoản dịch vụ", image: "/og-vi.png" },
      { path: "/en/policy/terms", lang: "en", heading: "Terms of Service", image: "/og-en.png" },
      {
        path: "/gui-file-dung-luong-lon",
        lang: "vi",
        heading: "Gửi file dung lượng lớn",
        image: "/og/large-files-vi.png",
      },
      {
        path: "/en/send-large-files",
        lang: "en",
        heading: "Send large files",
        image: "/og/large-files-en.png",
      },
      { path: "/gioi-thieu", lang: "vi", heading: "Giới thiệu onesend", image: "/og/about-vi.png" },
      { path: "/en/about", lang: "en", heading: "About onesend", image: "/og/about-en.png" },
    ];
    for (const { path, lang, heading, image } of pages) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()["cache-control"], path).toContain("no-transform");
      expect(response.headers()["x-robots-tag"], path).toBeUndefined();
      const html = await response.text();
      expect(html, path).toContain(`<html lang="${lang}" data-prerendered="${path}">`);
      expect(html, path).toContain(heading);
      expect(html, path).toContain('rel="canonical"');
      expect(html, path).toContain('hreflang="x-default"');
      expect(html, path).toContain(`${image}" />`);
      expect(html.includes('<script type="application/ld+json">'), path).toBe(
        !path.includes("/policy/"),
      );
      const picture = await request.get(image);
      expect(picture.status(), image).toBe(200);
      expect(picture.headers()["content-type"], image).toBe("image/png");
    }
  });

  test("keeps a session's page out of the index, and lists the public pages", async ({
    request,
  }) => {
    const session = await request.get("/s/12345678");
    expect(session.headers()["x-robots-tag"]).toBe("noindex, nofollow");
    const robots = await (await request.get("/robots.txt")).text();
    expect(robots).toContain("Disallow: /s/");
    expect(robots).toMatch(/Sitemap: https?:\/\/\S+\/sitemap\.xml/);
    const sitemap = await (await request.get("/sitemap.xml")).text();
    expect(sitemap.match(/<loc>/g)).toHaveLength(20);
    expect(sitemap).toMatch(/<loc>https?:\/\/\S+\/en\/send-large-files<\/loc>\n\s+<lastmod>/);
  });

  test("answers an address with no page with 404 and the not-found page, kept out of the index", async ({
    request,
  }) => {
    for (const path of [
      "/khong-co-trang-nay",
      "/en/no-such-page",
      "/_next/static/media/463dafcda517f24f-s.p.woff",
      "/s/12345678/x",
      "/pay/",
      "/policy",
    ]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
      expect(response.headers()["content-security-policy"], path).toContain("default-src 'none'");
      const html = await response.text();
      expect(html, path).toContain("<title>Không tìm thấy trang — onesend</title>");
      expect(html, path).toContain('<meta name="robots" content="noindex" />');
      expect(html, path).not.toContain('rel="canonical"');
    }
  });

  test("answers the pages only the browser draws with the start page's HTML, as before", async ({
    request,
  }) => {
    const home = await (await request.get("/")).text();
    for (const path of ["/s/12345678", "/s/1234-5678/", "/pay"]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      expect(response.headers()["x-robots-tag"], path).toBe("noindex, nofollow");
      expect(await response.text(), path).toBe(home);
    }
  });
});

test.describe("an address with no page, in the browser", () => {
  test.use({ locale: "en-US" });

  test("shows the not-found page in the visitor's language, and leads home", async ({ page }) => {
    const problems: string[] = [];
    page.on("console", (message) => {
      // The browser reports the page's own 404 as a resource that failed to load.
      if (message.type() === "error" && !message.text().includes("404")) {
        problems.push(message.text());
      }
    });
    page.on("pageerror", (error) => problems.push(error.message));

    const response = await page.goto("/khong-co-trang-nay");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");
    await expect(page).toHaveTitle("Page not found — onesend");
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.locator("html")).not.toHaveAttribute("data-shell");

    await page.getByRole("button", { name: "Back to start" }).click();
    await expect(page).toHaveURL(/\/en$/);
    await expect(page.getByTestId("free-limits")).toBeVisible();
    expect(problems).toEqual([]);
  });
});

test.describe("the prerendered pages in the browser", () => {
  test("are taken over by the app, and the language switch moves to the other address", async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    page.on("pageerror", (error) => problems.push(error.message));

    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("lang", "vi");
    await expect(page.getByRole("button", { name: "Gửi", exact: true })).toBeVisible();
    await expect(page.getByTestId("free-limits")).toBeVisible();

    await page.getByRole("button", { name: "EN", exact: true }).click();
    await expect(page).toHaveURL(/\/en$/);
    await expect(page).toHaveTitle(/Send files online with an 8-digit code/);
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await page.getByRole("link", { name: "Terms" }).click();
    await expect(page).toHaveURL(/\/en\/policy\/terms$/);
    await expect(page).toHaveTitle("Terms of Service — onesend");
    expect(problems).toEqual([]);
  });

  test("lead from every page's foot to the guides, and from a guide back to sending", async ({
    page,
  }) => {
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") problems.push(message.text());
    });
    page.on("pageerror", (error) => problems.push(error.message));

    await page.goto("/en");
    await page
      .getByRole("navigation", { name: "Guides" })
      .getByRole("link", { name: "Large files" })
      .click();
    await expect(page).toHaveURL(/\/en\/send-large-files$/);
    await expect(page).toHaveTitle("Send large files online – 2 GB free, up to 2 TB");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Send large files: 2 GB free, up to 2 TB when you need it",
    );
    await page.getByRole("button", { name: "VI", exact: true }).click();
    await expect(page).toHaveURL(/\/gui-file-dung-luong-lon$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(
      "Gửi file dung lượng lớn: 2 GB miễn phí, tới 2 TB khi cần",
    );
    await page.getByRole("link", { name: "Bắt đầu gửi" }).first().click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("button", { name: "Gửi", exact: true })).toBeVisible();
    expect(problems).toEqual([]);
  });

  test("say so when another page's script does not come, and load again when asked", async ({
    page,
  }) => {
    await page.goto("/en");
    await expect(page.getByTestId("free-limits")).toBeVisible();
    await page.route("**/assets/PolicyPage-*.js", (route) => route.abort());
    await page.getByRole("link", { name: "Terms" }).click();
    await expect(page.getByText("The connection was lost.")).toBeVisible();

    await page.unroute("**/assets/PolicyPage-*.js");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();
    await expect(page.getByText("The connection was lost.")).toHaveCount(0);
  });

  test("follow the language a visitor chose, from the address of the other one", async ({
    page,
  }) => {
    await page.goto("/en");
    await page.getByRole("button", { name: "VI", exact: true }).click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/en/policy/privacy");
    await expect(page).toHaveURL(/\/policy\/privacy$/);
    await expect(page.getByRole("heading", { name: "Chính sách quyền riêng tư" })).toBeVisible();
  });

  test("never show the start page's HTML on a session's address", async ({ page }) => {
    await page.goto("/s/12345678");
    await expect(page.getByText("1234 5678").first()).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-shell");
    await expect(page.locator('textarea[name="send-text"]')).toHaveCount(0);
    await expect(page).toHaveTitle("onesend");
  });
});
