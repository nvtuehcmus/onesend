export type FileKind = "image" | "pdf" | "video" | "audio" | "other";

export interface Preview {
  kind: Exclude<FileKind, "other">;
  mime: string;
}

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
  svg: { kind: "image", mime: "image/svg+xml" },
  pdf: { kind: "pdf", mime: "application/pdf" },
  mp4: { kind: "video", mime: "video/mp4" },
  m4v: { kind: "video", mime: "video/mp4" },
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

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

function knownPreview(name: string): Preview | null {
  const extension = extensionOf(name);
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

export function typeLetters(name: string): string {
  const extension = extensionOf(name);
  if (!/^[a-z0-9]{1,5}$/.test(extension)) return "";
  return extension.toUpperCase();
}

export interface PreviewSupport {
  heic: boolean;
  pdf: boolean;
  plays: (kind: "video" | "audio", mime: string) => boolean;
}

export function browserSupport(pdf: boolean): PreviewSupport {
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
