import type { DeviceHints } from "../transfer";

/**
 * A name for this device, from its browser and system, such as "Chrome ·
 * macOS". It is how the device shows up in the list of devices a plan key is
 * active on, so that the person can tell which one to sign out.
 */
export function deviceLabel(userAgent: string = navigator.userAgent): string {
  const browser =
    (/coc_coc_browser/i.test(userAgent) && "Cốc Cốc") ||
    (/edg\//i.test(userAgent) && "Edge") ||
    (/opr\/|opera/i.test(userAgent) && "Opera") ||
    (/samsungbrowser/i.test(userAgent) && "Samsung Internet") ||
    (/firefox|fxios/i.test(userAgent) && "Firefox") ||
    (/chrome|crios|chromium/i.test(userAgent) && "Chrome") ||
    (/safari/i.test(userAgent) && "Safari") ||
    "Browser";
  const system =
    (/iphone|ipod/i.test(userAgent) && "iPhone") ||
    (/ipad/i.test(userAgent) && "iPad") ||
    (/android/i.test(userAgent) && "Android") ||
    (/cros/i.test(userAgent) && "ChromeOS") ||
    (/mac os x|macintosh/i.test(userAgent) && "macOS") ||
    (/windows/i.test(userAgent) && "Windows") ||
    (/linux/i.test(userAgent) && "Linux") ||
    "";
  if (system) return `${browser} · ${system}`;
  return browser;
}

/** The parts of `navigator` that only some engines have. */
interface HintingNavigator {
  userAgent: string;
  maxTouchPoints: number;
  deviceMemory?: number;
  userAgentData?: { mobile: boolean };
}

/**
 * What this browser tells about the device, for sizing transfers. Chromium
 * tells the memory and whether it is a phone; Safari and Firefox tell neither,
 * so a phone is known by its user agent, and an iPad, which presents itself
 * as a Mac, by its touch screen.
 */
export function deviceHints(nav: HintingNavigator = navigator): DeviceHints {
  const memory = nav.deviceMemory;
  const mobile =
    nav.userAgentData?.mobile ??
    (/android|iphone|ipad|ipod|mobile/i.test(nav.userAgent) ||
      (/macintosh/i.test(nav.userAgent) && nav.maxTouchPoints > 1));
  let memoryGiB: number | null = null;
  if (typeof memory === "number" && memory > 0) memoryGiB = memory;
  return { memoryGiB, mobile };
}
