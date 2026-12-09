import type { CodecId } from "@onesend/server/protocol";
import { Codec } from "@onesend/server/protocol";

export const PROBE_BYTES = 256 * 1024;

const PROBE_RATIO = 0.9;

const KEEP_RATIO = 0.95;

const MISSES_BEFORE_PAUSE = 3;
const PAUSE_CHUNKS = 16;

const COMPRESSED_EXTENSIONS = new Set([
  "7z", "aac", "apk", "avi", "avif", "bz2", "docx", "epub", "flac", "gif", "gz", "heic", "jar",
  "jpeg", "jpg", "m4a", "m4v", "mkv", "mov", "mp3", "mp4", "odt", "ogg", "opus", "png", "pptx",
  "rar", "tgz", "webm", "webp", "xlsx", "xz", "zip", "zst",
]); // prettier-ignore

function extension(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

export class CompressionAdvisor {
  private readonly enabled: boolean;
  private misses = 0;
  private pausedUntil = 0;
  private speed: number | null = null;
  private ratio: number | null = null;

  constructor(
    readonly codec: CodecId,
    fileName: string,
  ) {
    this.enabled = codec !== Codec.None && !COMPRESSED_EXTENSIONS.has(extension(fileName));
  }

  shouldProbe(index: number, networkBps: number | null): boolean {
    if (!this.enabled || index < this.pausedUntil) return false;
    if (this.speed !== null && this.ratio !== null && networkBps !== null) {
      if (this.speed * (1 - this.ratio) <= networkBps) return false;
    }
    return true;
  }

  afterProbe(index: number, sampleBytes: number, compressedBytes: number): boolean {
    if (compressedBytes < sampleBytes * PROBE_RATIO) {
      this.misses = 0;
      return true;
    }
    this.miss(index);
    return false;
  }

  afterChunk(index: number, rawBytes: number, compressedBytes: number, ms: number): boolean {
    if (rawBytes > 0 && ms > 0) {
      this.speed = (rawBytes * 1000) / ms;
      this.ratio = compressedBytes / rawBytes;
    }
    if (compressedBytes < rawBytes * KEEP_RATIO) return true;
    this.miss(index);
    return false;
  }

  private miss(index: number): void {
    this.misses += 1;
    if (this.misses >= MISSES_BEFORE_PAUSE) {
      this.misses = 0;
      this.pausedUntil = index + 1 + PAUSE_CHUNKS;
    }
  }
}
