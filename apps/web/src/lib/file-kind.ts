/**
 * What a file is, told by the end of its name, and whether this browser can
 * show it. The type a sender declares is never used: it decides nothing here,
 * so it cannot make a file pass for another.
 */

export type FileKind = "image" | "pdf" | "video" | "audio" | "other";

/** How a file is shown, and the type its bytes are handed to the browser as. */
export interface Preview {
  kind: Exclude<FileKind, "other">;
  mime: string;
}

/** The types a browser may be able to show, by extension. Nothing that can run is among them. */
const PREVIEWS: Readonly<Record<string, Preview>> = {
  jpg: { kind: "image", mime: "image/jpeg" },
  jpeg: { kind: "image", mime: "image/jpeg" },
  jfif: { kind: "image", mime: "image/jpeg" },
  png: { kind: "image", mime: "image/png" },
  gif: { kind: "image", mime: "image/gif" },
  webp: { kind: "image", mime: "image/webp" },
  avif: { kind: "image", mime: "image/avif" },
  heic: { kind: "image", mime: "image/heic" },
  heif: { kind: "image", mime: "image/heif" },
  // Only ever as an `<img>`, which runs no script.
  svg: { kind: "image", mime: "image/svg+xml" },
  pdf: { kind: "pdf", mime: "application/pdf" },
  mp4: { kind: "video", mime: "video/mp4" },
  m4v: { kind: "video", mime: "video/mp4" },
  // A QuickTime file holds what an MP4 does, and browsers play it as one.
  mov: { kind: "video", mime: "video/mp4" },
  webm: { kind: "video", mime: "video/webm" },
  ogv: { kind: "video", mime: "video/ogg" },
  mp3: { kind: "audio", mime: "audio/mpeg" },
  m4a: { kind: "audio", mime: "audio/mp4" },
  aac: { kind: "audio", mime: "audio/aac" },
  wav: { kind: "audio", mime: "audio/wav" },
  ogg: { kind: "audio", mime: "audio/ogg" },
  oga: { kind: "audio", mime: "audio/ogg" },
  opus: { kind: "audio", mime: "audio/ogg" },
  flac: { kind: "audio", mime: "audio/flac" },
  weba: { kind: "audio", mime: "audio/webm" },
};

/** Types people know by kind that no browser shows: they are named, not offered to be seen. */
const OTHER_KINDS: Readonly<Record<string, FileKind>> = {
  avi: "video",
  mkv: "video",
  wmv: "video",
  "3gp": "video",
  bmp: "image",
  tif: "image",
  tiff: "image",
  wma: "audio",
  amr: "audio",
};

/** The end of a name after its last dot, in lower case; empty when there is none. */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

function knownPreview(name: string): Preview | null {
  const extension = extensionOf(name);
  // `hasOwn`, so that a file called "x.constructor" finds nothing.
  if (!Object.hasOwn(PREVIEWS, extension)) return null;
  return PREVIEWS[extension] ?? null;
}

export function fileKind(name: string): FileKind {
  const preview = knownPreview(name);
  if (preview) return preview.kind;
  const extension = extensionOf(name);
  if (!Object.hasOwn(OTHER_KINDS, extension)) return "other";
  return OTHER_KINDS[extension] ?? "other";
}

/** The letters printed where a file has no picture: its extension, or nothing when that is too long. */
export function typeLetters(name: string): string {
  const extension = extensionOf(name);
  if (!/^[a-z0-9]{1,5}$/.test(extension)) return "";
  return extension.toUpperCase();
}

/** What previews depend on in a browser. */
export interface PreviewSupport {
  /** Safari, the one browser that decodes HEIC pictures. */
  heic: boolean;
  /** The PDF viewer's origin is set up. */
  pdf: boolean;
  /** Whether the browser may be able to play a type. */
  plays: (kind: "video" | "audio", mime: string) => boolean;
}

/** Asks this browser. `pdf` says whether the PDF viewer is there. */
export function browserSupport(pdf: boolean): PreviewSupport {
  // Asked once per type: every file of a list asks, each time the list is drawn.
  const played = new Map<string, boolean>();
  return {
    heic: navigator.vendor.startsWith("Apple"),
    pdf,
    plays: (kind, mime) => {
      const known = played.get(mime);
      if (known !== undefined) return known;
      const answer = document.createElement(kind).canPlayType(mime) !== "";
      played.set(mime, answer);
      return answer;
    },
  };
}

/**
 * How this browser would show a file; null when it cannot, and the file is
 * only to be downloaded. A yes is no promise: the file may hold a format the
 * type does not name, and then the viewer says so.
 */
export function previewOf(name: string, support: PreviewSupport): Preview | null {
  const preview = knownPreview(name);
  if (!preview) return null;
  if (preview.kind === "pdf" && !support.pdf) return null;
  if (preview.mime === "image/heic" || preview.mime === "image/heif") {
    if (!support.heic) return null;
  }
  if (preview.kind === "video" || preview.kind === "audio") {
    if (!support.plays(preview.kind, preview.mime)) return null;
  }
  return preview;
}
