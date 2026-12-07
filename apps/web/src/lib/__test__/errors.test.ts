import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "../../transfer";
import { errorText } from "../errors";
import type { Translate } from "../i18n";
import { translate } from "../i18n";
import { SaveCancelledError } from "../sinks";

const inVietnamese: Translate = (key, values) => translate("vi", key, values);
const inEnglish: Translate = (key, values) => translate("en", key, values);

/** The time a message shows for a moment, as the app formats it. */
const shown = (at: Date) =>
  at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

describe("error messages", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tell a blocked network when it may enter again, never too early", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 4, 14, 5, 30));
    const blocked = new ApiError(429, "ENTRY_BLOCKED", 3_600);

    // 15:05:30 shows as 15:06: rounded up to the minute.
    const time = shown(new Date(2026, 11, 4, 15, 6));
    expect(errorText(inVietnamese, blocked)).toContain(time);
    expect(errorText(inVietnamese, blocked)).toContain("nhập sai");
    expect(errorText(inEnglish, blocked)).toContain(time);
  });

  it("keep naming the next free day for the daily allowance", () => {
    vi.useFakeTimers();
    const now = new Date(Date.UTC(2026, 11, 4, 10, 0));
    vi.setSystemTime(now);
    const used = new ApiError(429, "LIMIT_FREE_DAILY");
    const midnight = new Date(Date.UTC(2026, 11, 5));
    expect(errorText(inEnglish, used)).toContain(shown(midnight));
  });

  it("say what to do when the browser does not save a file", () => {
    expect(errorText(inVietnamese, new SaveCancelledError())).toContain("Chrome hoặc Safari");
    expect(errorText(inEnglish, new SaveCancelledError())).toContain("Chrome or Safari");
  });

  it("name an error nobody expected by its kind, with nothing of its contents", () => {
    const unexpected = new DOMException("khoá bí mật", "DataCloneError");
    expect(errorText(inVietnamese, unexpected)).toBe(
      "Có lỗi xảy ra. Hãy thử lại. (DataCloneError)",
    );
    const blocked = new ApiError(403, "unknown");
    expect(errorText(inEnglish, blocked)).toBe("Something went wrong. Try again. (403 unknown)");
  });
});
