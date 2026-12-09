import { describe, expect, it } from "vitest";

import { isServableLogo, MAX_LOGO_BYTES, sniffLogoType } from "../sponsor.service";

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(
    parts.flatMap((part) => {
      if (typeof part === "string") return [...part].map((char) => char.charCodeAt(0));
      return part;
    }),
  );

const PNG = bytes([0x89], "PNG", [0x0d, 0x0a, 0x1a, 0x0a], [0, 0, 0, 13]);
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const WEBP = bytes("RIFF", [0x24, 0, 0, 0], "WEBPVP8 ");
const AVIF = bytes([0, 0, 0, 0x1c], "ftypavif", [0, 0, 0, 0]);

describe("reading a logo's format", () => {
  it("recognises the four raster formats by their signature", () => {
    expect(sniffLogoType(PNG)).toBe("image/png");
    expect(sniffLogoType(JPEG)).toBe("image/jpeg");
    expect(sniffLogoType(WEBP)).toBe("image/webp");
    expect(sniffLogoType(AVIF)).toBe("image/avif");
    expect(sniffLogoType(bytes([0, 0, 0, 0x1c], "ftypavis"))).toBe("image/avif");
  });

  it("refuses documents and anything else", () => {
    expect(sniffLogoType(bytes('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(sniffLogoType(bytes("<!doctype html>"))).toBeNull();
    expect(sniffLogoType(bytes("GIF89a"))).toBeNull();
    expect(sniffLogoType(bytes("RIFF", [0, 0, 0, 0], "WAVE"))).toBeNull();
    expect(sniffLogoType(bytes([0, 0, 0, 0x1c], "ftypmp42"))).toBeNull();
    expect(sniffLogoType(new Uint8Array(0))).toBeNull();
    expect(sniffLogoType(bytes([0x89], "PN"))).toBeNull();
  });
});

describe("serving a stored logo", () => {
  it("serves bytes only under the type they really are", () => {
    expect(isServableLogo(PNG, "image/png")).toBe(true);
    expect(isServableLogo(PNG, "image/jpeg")).toBe(false);
    expect(isServableLogo(bytes("<svg/>"), "image/svg+xml")).toBe(false);
    expect(isServableLogo(bytes("<html>"), "image/png")).toBe(false);
  });

  it("serves nothing empty or over the limit", () => {
    expect(isServableLogo(new Uint8Array(0), "image/png")).toBe(false);
    const atLimit = new Uint8Array(MAX_LOGO_BYTES);
    atLimit.set(PNG);
    expect(isServableLogo(atLimit, "image/png")).toBe(true);
    const over = new Uint8Array(MAX_LOGO_BYTES + 1);
    over.set(PNG);
    expect(isServableLogo(over, "image/png")).toBe(false);
  });
});
