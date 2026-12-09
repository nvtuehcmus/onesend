import { describe, expect, it } from "vitest";

import { tokenFrom } from "../ports/bot-check.port";

const ORIGIN = "https://check.onesend.click";
const frame = {} as Window;

function message(data: unknown, origin = ORIGIN, source: unknown = frame): MessageEvent {
  return { data, origin, source } as unknown as MessageEvent;
}

describe("a token from the bot-check page", () => {
  it("is taken from the check page's origin and from the frame this page opened", () => {
    expect(tokenFrom(message({ type: "onesend-check", token: "t0k3n" }), ORIGIN, frame)).toBe(
      "t0k3n",
    );
  });

  it("is ignored from any other origin or window", () => {
    const valid = { type: "onesend-check", token: "t0k3n" };
    expect(tokenFrom(message(valid, "https://evil.example"), ORIGIN, frame)).toBeNull();
    expect(tokenFrom(message(valid, ORIGIN, {}), ORIGIN, frame)).toBeNull();
    expect(tokenFrom(message(valid), ORIGIN, null)).toBeNull();
  });

  it("is ignored when the message is not one the check page sends", () => {
    for (const data of [
      null,
      "t0k3n",
      { type: "onesend-check-failed" },
      { type: "onesend-check", token: 42 },
      { type: "onesend-check", token: "" },
      { type: "onesend-check", token: "x".repeat(2049) },
    ]) {
      expect(tokenFrom(message(data), ORIGIN, frame), JSON.stringify(data)).toBeNull();
    }
  });
});
