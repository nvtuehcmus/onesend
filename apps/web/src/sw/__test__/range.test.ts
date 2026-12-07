import { describe, expect, it } from "vitest";

import { parseRange } from "../range";

describe("the bytes a player asks for", () => {
  it("reads the two forms browsers send", () => {
    expect(parseRange("bytes=0-1")).toEqual({ start: 0, end: 1 });
    expect(parseRange("bytes=1048576-")).toEqual({ start: 1048576, end: null });
    expect(parseRange(" bytes=5-5 ")).toEqual({ start: 5, end: 5 });
    expect(parseRange(null)).toEqual({ start: 0, end: null });
  });

  it("understands nothing else", () => {
    for (const header of ["", "bytes", "bytes=-500", "bytes=9-3", "bytes=0-1,5-9", "items=0-1"]) {
      expect(parseRange(header), header).toBeNull();
    }
    expect(parseRange(`bytes=${"9".repeat(16)}-`)).toBeNull();
  });
});
