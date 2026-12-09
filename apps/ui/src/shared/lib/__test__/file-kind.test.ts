import { describe, expect, it } from "vitest";

import type { PreviewSupport } from "../file-kind";
import { extensionOf, fileKind, previewOf, typeLetters } from "../file-kind";

const EVERYTHING: PreviewSupport = { heic: true, pdf: true, plays: () => true };
const NOTHING: PreviewSupport = { heic: false, pdf: false, plays: () => false };

describe("what a file is, by its name", () => {
  it("reads the end of the name, whatever its case", () => {
    expect(extensionOf("Anh-cuoi.JPG")).toBe("jpg");
    expect(extensionOf("a.b.tar.gz")).toBe("gz");
    expect(extensionOf("Makefile")).toBe("");
    expect(extensionOf(".env")).toBe("");
    expect(extensionOf("ends-with-a-dot.")).toBe("");
  });

  it("names the kind", () => {
    expect(fileKind("bien.jpeg")).toBe("image");
    expect(fileKind("hop-dong.PDF")).toBe("pdf");
    expect(fileKind("phim.mov")).toBe("video");
    expect(fileKind("phim.mkv")).toBe("video");
    expect(fileKind("ghi-am.m4a")).toBe("audio");
    expect(fileKind("bao-cao.xlsx")).toBe("other");
    expect(fileKind("anh.jpg.exe")).toBe("other");
    expect(fileKind("x.constructor")).toBe("other");
    expect(fileKind("x.__proto__")).toBe("other");
  });

  it("prints the extension on the plate only when it is short and plain", () => {
    expect(typeLetters("bao-cao.xlsx")).toBe("XLSX");
    expect(typeLetters("phim.mp4")).toBe("MP4");
    expect(typeLetters("ban.sao-luu-cu")).toBe("");
    expect(typeLetters("ảnh.ảnh")).toBe("");
    expect(typeLetters("README")).toBe("");
  });
});

describe("what a browser can show", () => {
  it("hands the bytes over as the type the name says, never another", () => {
    expect(previewOf("a.jpg", EVERYTHING)).toEqual({ kind: "image", mime: "image/jpeg" });
    expect(previewOf("a.svg", EVERYTHING)).toEqual({ kind: "image", mime: "image/svg+xml" });
    expect(previewOf("a.mov", EVERYTHING)).toEqual({ kind: "video", mime: "video/mp4" });
    expect(previewOf("a.pdf", EVERYTHING)).toEqual({ kind: "pdf", mime: "application/pdf" });
  });

  it("never offers a page, a script or a document", () => {
    for (const name of ["a.html", "a.htm", "a.xhtml", "a.js", "a.mht", "a.docx", "a.txt", "a"]) {
      expect(previewOf(name, EVERYTHING), name).toBeNull();
    }
  });

  it("offers only what this browser reads", () => {
    expect(previewOf("a.heic", NOTHING)).toBeNull();
    expect(previewOf("a.pdf", NOTHING)).toBeNull();
    expect(previewOf("a.mp4", NOTHING)).toBeNull();
    expect(previewOf("a.mp3", NOTHING)).toBeNull();
    expect(previewOf("a.png", NOTHING)?.kind).toBe("image");
    const mp4Only: PreviewSupport = { ...NOTHING, plays: (_, mime) => mime === "video/mp4" };
    expect(previewOf("a.mp4", mp4Only)?.kind).toBe("video");
    expect(previewOf("a.webm", mp4Only)).toBeNull();
  });
});
