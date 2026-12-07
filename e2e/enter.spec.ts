import { expect, test } from "@playwright/test";

const SCREENS = { phone: 320, tablet: 768, computer: 1280 };

test.describe("the field a code is typed into", () => {
  for (const [screen, width] of Object.entries(SCREENS)) {
    test(`shows the whole code on a ${screen}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/en");
      await page.getByRole("tab", { name: "Receive", exact: true }).click();
      const field = page.locator("input[name=code]");
      await field.pressSequentially("12345678");
      await expect(field).toHaveValue("1234 5678");

      // Nothing of it is out of sight, and it has not moved off its slots to make room for the caret.
      const { hidden, moved } = await field.evaluate((input) => ({
        hidden: input.scrollWidth - input.clientWidth,
        moved: input.scrollLeft,
      }));
      expect({ hidden, moved }).toEqual({ hidden: 0, moved: 0 });
    });
  }
});
