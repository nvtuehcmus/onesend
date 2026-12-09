import { describe, expect, it } from "vitest";

import { consentRequired } from "../session.service";

describe("where measuring waits for the visitor's consent", () => {
  it("is the European Economic Area, its outermost regions, the United Kingdom and Switzerland", () => {
    for (const country of [
      "DE",
      "FR",
      "IE",
      "PL",
      "RE",
      "GP",
      "AX",
      "NO",
      "IS",
      "LI",
      "GB",
      "JE",
      "GI",
      "CH",
    ]) {
      expect(consentRequired(country), country).toBe(true);
    }
  });

  it("is not elsewhere", () => {
    for (const country of ["VN", "US", "JP", "SG", "AU", "TR", "UA", "RS", "BR"]) {
      expect(consentRequired(country), country).toBe(false);
    }
  });

  it("is anywhere the country cannot be told", () => {
    for (const country of [null, undefined, "", "XX", "T1", "de", "DEU"]) {
      expect(consentRequired(country), String(country)).toBe(true);
    }
  });
});
