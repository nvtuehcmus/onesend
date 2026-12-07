import { describe, expect, it } from "vitest";

import { isWellFormedDeviceToken, passState, sessionExpiry } from "../pass.policy";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

describe("a session's lifetime", () => {
  it("is its plan's without a key", () => {
    expect(sessionExpiry(NOW, 86_400, null, 31)).toBe(NOW + DAY);
  });

  it("follows the key, but never falls below the plan's own", () => {
    expect(sessionExpiry(NOW, 86_400, NOW + 7 * DAY, 31)).toBe(NOW + 7 * DAY);
    // A key with an hour left still gives a full day.
    expect(sessionExpiry(NOW, 86_400, NOW + 3_600_000, 31)).toBe(NOW + DAY);
  });

  it("never exceeds the longest a session may live", () => {
    expect(sessionExpiry(NOW, 86_400, NOW + 90 * DAY, 31)).toBe(NOW + 31 * DAY);
  });
});

describe("a key's state", () => {
  it("is unpaid until its first order is paid, then active until it runs out", () => {
    expect(passState({ state: "unpaid", expires_at: null }, NOW)).toBe("unpaid");
    expect(passState({ state: "active", expires_at: NOW + 1 }, NOW)).toBe("active");
    expect(passState({ state: "active", expires_at: NOW }, NOW)).toBe("expired");
  });
});

describe("device tokens", () => {
  it("are recognised by their shape before any lookup", () => {
    expect(isWellFormedDeviceToken(`p1.${"A".repeat(43)}`)).toBe(true);
    expect(isWellFormedDeviceToken(`p1.${"A".repeat(42)}`)).toBe(false);
    expect(isWellFormedDeviceToken(`t1.${"A".repeat(43)}`)).toBe(false);
  });
});
