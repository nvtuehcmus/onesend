import type { CodecId } from "@onesend/shared/protocol";
import { Codec } from "@onesend/shared/protocol";

/**
 * Decides, chunk by chunk, whether compressing is worth it.
 *
 * Compression helps only when it saves more sending time than it costs in
 * CPU time. Text, logs, CSV and source code shrink several times; photos,
 * video and archives are already compressed and gain nothing; and on a fast
 * link the CPU is the slower of the two. So the advisor:
 *
 * - skips files whose extension says "already compressed";
 * - compresses a small sample of a chunk first, and the whole chunk only when
 *   the sample shrank;
 * - stops sampling for a while after several chunks in a row gained nothing;
 * - stops compressing when the measured compression speed cannot beat the
 *   measured network speed.
 */

/** Bytes compressed as a sample before committing to a whole chunk. */
export const PROBE_BYTES = 256 * 1024;

/** A sample must shrink below this share of its size for the chunk to be compressed. */
const PROBE_RATIO = 0.9;

/** A compressed chunk is sent only when it is below this share of the raw size. */
const KEEP_RATIO = 0.95;

const MISSES_BEFORE_PAUSE = 3;
const PAUSE_CHUNKS = 16;

/** File types that are compressed already. Sampling them would only waste time. */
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
  /** Raw bytes compressed per second, from the last whole chunk. */
  private speed: number | null = null;
  /** Compressed size over raw size, from the last whole chunk. */
  private ratio: number | null = null;

  constructor(
    readonly codec: CodecId,
    fileName: string,
  ) {
    this.enabled = codec !== Codec.None && !COMPRESSED_EXTENSIONS.has(extension(fileName));
  }

  /**
   * Whether to sample chunk `index`. `networkBps` is the current upload speed
   * in bytes per second, or null while it is not known yet.
   */
  shouldProbe(index: number, networkBps: number | null): boolean {
    if (!this.enabled || index < this.pausedUntil) return false;
    if (this.speed !== null && this.ratio !== null && networkBps !== null) {
      // Compressing a byte costs 1/speed seconds and saves (1 - ratio)/network
      // seconds of sending. It pays only when the saving is larger.
      if (this.speed * (1 - this.ratio) <= networkBps) return false;
    }
    return true;
  }

  /** Reports a sample's result. Returns whether to compress the whole chunk. */
  afterProbe(index: number, sampleBytes: number, compressedBytes: number): boolean {
    if (compressedBytes < sampleBytes * PROBE_RATIO) {
      this.misses = 0;
      return true;
    }
    this.miss(index);
    return false;
  }

  /** Reports a whole chunk's result. Returns whether to send the compressed form. */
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
