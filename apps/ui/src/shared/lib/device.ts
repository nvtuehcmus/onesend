import type { DeviceHints } from "../../modules/transfer";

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

interface HintingNavigator {
  userAgent: string;
  maxTouchPoints: number;
  deviceMemory?: number;
  userAgentData?: { mobile: boolean };
}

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
