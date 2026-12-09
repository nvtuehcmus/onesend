import { describe, expect, it } from "vitest";

import {
  concat,
  equalBytes,
  fromBase64Url,
  fromHex,
  fromUtf8,
  randomBytes,
  toBase64Url,
  toHex,
  u32be,
  utf8,
} from "../bytes";
import { ProtocolError } from "../errors";

describe("bytes", () => {
  it("round-trips base64url and hex for every length up to 64", () => {
    for (let length = 0; length <= 64; length++) {
      const bytes = randomBytes(length);
      expect(equalBytes(fromBase64Url(toBase64Url(bytes)), bytes)).toBe(true);
      expect(equalBytes(fromHex(toHex(bytes)), bytes)).toBe(true);
    }
  });

  it("emits base64url without padding or URL-unsafe characters", () => {
    expect(toBase64Url(Uint8Array.of(0xfb, 0xff, 0xfe))).toBe("-__-");
    expect(toBase64Url(Uint8Array.of(0xff))).toBe("_w");
  });

  it("rejects malformed base64url and hex", () => {
    for (const bad of ["a", "ab=", "a+b/", "a b", "ab\n"]) {
      expect(() => fromBase64Url(bad), bad).toThrow(ProtocolError);
    }
    for (const bad of ["a", "AB", "zz", "0x00", "00 "]) {
      expect(() => fromHex(bad), bad).toThrow(ProtocolError);
    }
  });

  it("encodes unsigned 32-bit integers big-endian", () => {
    expect([...u32be(0)]).toEqual([0, 0, 0, 0]);
    expect([...u32be(0x01020304)]).toEqual([1, 2, 3, 4]);
    expect([...u32be(0xffffffff)]).toEqual([255, 255, 255, 255]);
    for (const bad of [-1, 0x1_0000_0000, 1.5, Number.NaN]) {
      expect(() => u32be(bad), String(bad)).toThrow(ProtocolError);
    }
  });

  it("decodes UTF-8 strictly", () => {
    expect(fromUtf8(utf8("báo cáo tháng 12"))).toBe("báo cáo tháng 12");
    expect(() => fromUtf8(Uint8Array.of(0xff, 0xfe))).toThrow(ProtocolError);
  });

  it("concatenates and compares", () => {
    const joined = concat(Uint8Array.of(1), new Uint8Array(0), Uint8Array.of(2, 3));
    expect([...joined]).toEqual([1, 2, 3]);
    expect(equalBytes(joined, Uint8Array.of(1, 2, 3))).toBe(true);
    expect(equalBytes(joined, Uint8Array.of(1, 2, 4))).toBe(false);
    expect(equalBytes(joined, Uint8Array.of(1, 2))).toBe(false);
  });
});
