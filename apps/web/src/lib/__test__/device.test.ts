import { deviceBudget } from "../../transfer";
import { describe, expect, it } from "vitest";

import { deviceHints } from "../device";

const MiB = 1024 * 1024;

const CHROME_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const CHROME_ANDROID =
  "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36";
const SAFARI_MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15";
const SAFARI_IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1";
const FIREFOX_ANDROID = "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0";
const FIREFOX_WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0";

describe("what the browser tells about the device", () => {
  it("takes Chromium's memory and form factor as they are", () => {
    const desktop = {
      userAgent: CHROME_MAC,
      maxTouchPoints: 0,
      deviceMemory: 8,
      userAgentData: { mobile: false },
    };
    expect(deviceHints(desktop)).toEqual({ memoryGiB: 8, mobile: false });
    expect(deviceBudget(deviceHints(desktop))).toBe(256 * MiB);

    const phone = {
      userAgent: CHROME_ANDROID,
      maxTouchPoints: 5,
      deviceMemory: 2,
      userAgentData: { mobile: true },
    };
    expect(deviceHints(phone)).toEqual({ memoryGiB: 2, mobile: true });
    expect(deviceBudget(deviceHints(phone))).toBe(48 * MiB);
  });

  it("knows a phone or an iPad by its user agent and touch screen where nothing is told", () => {
    expect(deviceHints({ userAgent: SAFARI_IPHONE, maxTouchPoints: 5 })).toEqual({
      memoryGiB: null,
      mobile: true,
    });
    // An iPad presents itself as a Mac, with a touch screen.
    expect(deviceHints({ userAgent: SAFARI_MAC, maxTouchPoints: 5 }).mobile).toBe(true);
    expect(deviceHints({ userAgent: SAFARI_MAC, maxTouchPoints: 0 }).mobile).toBe(false);
    expect(deviceHints({ userAgent: FIREFOX_ANDROID, maxTouchPoints: 5 }).mobile).toBe(true);
    expect(deviceHints({ userAgent: FIREFOX_WINDOWS, maxTouchPoints: 0 })).toEqual({
      memoryGiB: null,
      mobile: false,
    });
    // A phone that keeps quiet gets the smallest budget; a computer a middle one.
    expect(deviceBudget(deviceHints({ userAgent: SAFARI_IPHONE, maxTouchPoints: 5 }))).toBe(
      48 * MiB,
    );
    expect(deviceBudget(deviceHints({ userAgent: SAFARI_MAC, maxTouchPoints: 0 }))).toBe(128 * MiB);
  });
});
