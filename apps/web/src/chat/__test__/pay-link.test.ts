import { describe, expect, it } from "vitest";

import { readPayLink } from "../pay-link";

describe("a pay link", () => {
  it("says what is paid for, and in which conversation", () => {
    expect(readPayLink("#plus=SX7K2M9QH4")).toEqual({ what: "plus", chat: "SX7K2M9QH4" });
    expect(readPayLink("#gift=SX7K2M9QH4")).toEqual({ what: "gift", chat: "SX7K2M9QH4" });
  });

  it("does without the conversation", () => {
    expect(readPayLink("#plus")).toEqual({ what: "plus", chat: "" });
  });

  it("is told from everything else", () => {
    for (const hash of ["", "#", "#house=SX7K2M9QH4", "#cGx1cw"]) {
      expect(readPayLink(hash), hash).toBeNull();
    }
  });
});
