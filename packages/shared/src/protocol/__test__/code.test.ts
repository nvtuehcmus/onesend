import { describe, expect, it } from "vitest";

import { equalBytes, randomBytes } from "../bytes";
import {
  buildShareLink,
  formatSessionCode,
  normalizeSessionCode,
  parseLinkSecret,
  randomSessionCode,
} from "../code";
import { generatePassword, isAcceptablePassword } from "../password";

describe("session code", () => {
  it("generates eight digits that never start with zero", () => {
    for (let i = 0; i < 2000; i++) {
      expect(randomSessionCode()).toMatch(/^[1-9][0-9]{7}$/);
    }
  });

  it("accepts what people type and rejects everything else", () => {
    expect(normalizeSessionCode("1234 5678")).toBe("12345678");
    expect(normalizeSessionCode(" 1234-5678 ")).toBe("12345678");
    expect(normalizeSessionCode("12345678")).toBe("12345678");
    for (const bad of ["", "1234567", "123456789", "01234567", "1234a678", "１２３４５６７８"]) {
      expect(normalizeSessionCode(bad), bad).toBeNull();
    }
  });

  it("formats in two groups", () => {
    expect(formatSessionCode("12345678")).toBe("1234 5678");
  });
});

describe("share link", () => {
  it("keeps the link secret in the fragment and reads it back", () => {
    const secret = randomBytes(32);
    const link = buildShareLink("https://example.test", "12345678", secret);
    const url = new URL(link);
    expect(url.pathname).toBe("/s/12345678");
    expect(url.search).toBe("");
    expect(equalBytes(parseLinkSecret(url.hash)!, secret)).toBe(true);
  });

  it("has no fragment for password sessions", () => {
    expect(buildShareLink("https://example.test", "12345678")).toBe(
      "https://example.test/s/12345678",
    );
  });

  it("rejects fragments that are not a link secret", () => {
    for (const bad of ["", "#", "#k=", "#k=abc", "#x=abc", `#k=${"A".repeat(44)}`, "#k=a b"]) {
      expect(parseLinkSecret(bad), bad).toBeNull();
    }
  });
});

describe("password helpers", () => {
  it("generates four groups from the unambiguous alphabet", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const password = generatePassword();
      expect(password).toMatch(/^[0-9a-hjkmnp-tv-z]{4}(-[0-9a-hjkmnp-tv-z]{4}){3}$/);
      expect(isAcceptablePassword(password)).toBe(true);
      seen.add(password);
    }
    expect(seen.size).toBe(200);
  });

  it("counts characters, not UTF-16 units, for the minimum length", () => {
    expect(isAcceptablePassword("1234567")).toBe(false);
    expect(isAcceptablePassword("12345678")).toBe(true);
    // Seven emoji are fourteen UTF-16 units but only seven characters.
    expect(isAcceptablePassword("😀".repeat(7))).toBe(false);
  });
});
