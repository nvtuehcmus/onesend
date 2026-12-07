import { describe, expect, it } from "vitest";

import { keepsFileHandles } from "../file-handles";

/** A browser as `navigator.userAgentData` describes it. */
function browser(mobile: boolean, ...brands: [string, string][]) {
  return {
    userAgentData: { mobile, brands: brands.map(([brand, version]) => ({ brand, version })) },
  };
}

describe("which browsers keep handles to files", () => {
  it("keeps them in Chrome and Edge on a computer, from version 158", () => {
    expect(
      keepsFileHandles(
        browser(false, ["Chromium", "158"], ["Not.A/Brand", "24"], ["Google Chrome", "158"]),
      ),
    ).toBe(true);
    expect(keepsFileHandles(browser(false, ["Microsoft Edge", "160"], ["Chromium", "160"]))).toBe(
      true,
    );
  });

  it("keeps none in an older Chrome", () => {
    expect(keepsFileHandles(browser(false, ["Chromium", "157"], ["Google Chrome", "157"]))).toBe(
      false,
    );
  });

  it("keeps none in other Chromium browsers, where reading a handle back may crash", () => {
    // Chrome for Testing 153, as Playwright runs it, crashed reading one back.
    expect(keepsFileHandles(browser(false, ["Chromium", "153"], ["Not_A Brand", "8"]))).toBe(false);
    expect(keepsFileHandles(browser(false, ["HeadlessChrome", "153"], ["Chromium", "153"]))).toBe(
      false,
    );
    expect(keepsFileHandles(browser(false, ["Opera", "125"], ["Chromium", "158"]))).toBe(false);
  });

  it("keeps none on a phone, nor where the browser does not say what it is", () => {
    expect(keepsFileHandles(browser(true, ["Google Chrome", "158"]))).toBe(false);
    expect(keepsFileHandles({})).toBe(false);
    expect(keepsFileHandles(undefined)).toBe(false);
  });
});
