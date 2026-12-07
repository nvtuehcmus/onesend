import { Codec } from "@onesend/shared/protocol";
import { describe, expect, it } from "vitest";

import { CompressionAdvisor } from "../advisor";
import type { CodecSupport } from "../codec";
import { compress, decompress, nativeCodecs, senderCodec } from "../codec";
import { ApiError, TransferError } from "../errors";
import { ConcurrencyTuner, isRetryable, RateMeter, runQueue, withRetry } from "../flow";
import { isRiskyFileName, safeFileName, safeLabel } from "../names";

const MiB = 1024 * 1024;

describe("codec", () => {
  const data = new TextEncoder().encode("abcabcabc ".repeat(5000));

  it("round-trips deflate-raw and shrinks repetitive data", async () => {
    const packed = await compress(Codec.DeflateRaw, data);
    expect(packed.length).toBeLessThan(data.length / 10);
    expect(await decompress(Codec.DeflateRaw, packed, data.length)).toEqual(data);
  });

  it("passes uncompressed chunks through, checking their length", async () => {
    expect(await decompress(Codec.None, data, data.length)).toBe(data);
    await expect(decompress(Codec.None, data, data.length - 1)).rejects.toMatchObject({
      code: "bad_length",
    });
  });

  it("stops a chunk that expands beyond what the file allows", async () => {
    const bomb = await compress(Codec.DeflateRaw, new Uint8Array(8 * MiB));
    expect(bomb.length).toBeLessThan(64 * 1024);
    await expect(decompress(Codec.DeflateRaw, bomb, 1024)).rejects.toMatchObject({
      code: "bad_length",
    });
    await expect(decompress(Codec.DeflateRaw, bomb, 8 * MiB + 1)).rejects.toMatchObject({
      code: "bad_length",
    });
  });

  it("stops a far larger bomb early, and still decodes data longer than one input slice", async () => {
    // 256 MiB of zeros in about 256 KiB: refused once the output passes the limit.
    const bomb = await compress(Codec.DeflateRaw, new Uint8Array(256 * MiB));
    const before = process.memoryUsage().arrayBuffers;
    await expect(decompress(Codec.DeflateRaw, bomb, MiB)).rejects.toMatchObject({
      code: "bad_length",
    });
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(64 * MiB);

    const text = new TextEncoder().encode(
      Array.from({ length: 40_000 }, (_, index) => `line ${index}\n`).join(""),
    );
    const packed = await compress(Codec.DeflateRaw, text);
    expect(packed.length).toBeGreaterThan(16 * 1024);
    expect(await decompress(Codec.DeflateRaw, packed, text.length)).toEqual(text);
  });

  it("reports garbage and codecs the platform lacks", async () => {
    await expect(
      decompress(Codec.DeflateRaw, new Uint8Array([255, 255, 255, 255]), 10),
    ).rejects.toBeInstanceOf(TransferError);

    const none: CodecSupport = { canCompress: () => false, canDecompress: () => false };
    await expect(decompress(Codec.Zstd, data, 10, none)).rejects.toMatchObject({
      code: "codec_unsupported",
    });
    // zstd is refused even where the platform decodes it, until its expansion can be bounded.
    const all: CodecSupport = { canCompress: () => true, canDecompress: () => true };
    await expect(decompress(Codec.Zstd, data, 10, all)).rejects.toMatchObject({
      code: "codec_unsupported",
    });
    expect(senderCodec(none)).toBe(Codec.None);
    expect(senderCodec(nativeCodecs)).toBe(Codec.DeflateRaw);
  });
});

describe("compression advisor", () => {
  it("never samples files that are compressed already", () => {
    for (const name of ["a.jpg", "b.MP4", "c.tar.gz", "d.zip", "e.docx"]) {
      expect(new CompressionAdvisor(Codec.DeflateRaw, name).shouldProbe(0, null), name).toBe(false);
    }
    expect(new CompressionAdvisor(Codec.DeflateRaw, "notes.txt").shouldProbe(0, null)).toBe(true);
    expect(new CompressionAdvisor(Codec.None, "notes.txt").shouldProbe(0, null)).toBe(false);
  });

  it("compresses a chunk only when its sample shrank", () => {
    const advisor = new CompressionAdvisor(Codec.DeflateRaw, "a.csv");
    expect(advisor.afterProbe(0, 1000, 400)).toBe(true);
    expect(advisor.afterProbe(1, 1000, 950)).toBe(false);
  });

  it("sends the raw chunk when compression gained almost nothing", () => {
    const advisor = new CompressionAdvisor(Codec.DeflateRaw, "a.dat");
    expect(advisor.afterChunk(0, 1000, 500, 10)).toBe(true);
    expect(advisor.afterChunk(1, 1000, 960, 10)).toBe(false);
  });

  it("pauses sampling after several chunks in a row gained nothing", () => {
    const advisor = new CompressionAdvisor(Codec.DeflateRaw, "a.dat");
    for (let index = 0; index < 3; index++) {
      expect(advisor.shouldProbe(index, null)).toBe(true);
      advisor.afterProbe(index, 1000, 990);
    }
    expect(advisor.shouldProbe(3, null)).toBe(false);
    expect(advisor.shouldProbe(18, null)).toBe(false);
    // The content of a file can change (an archive of mixed files), so it tries again later.
    expect(advisor.shouldProbe(19, null)).toBe(true);
  });

  it("stops compressing when the network is faster than compression can pay for", () => {
    const advisor = new CompressionAdvisor(Codec.DeflateRaw, "a.log");
    // 50 MB/s of compression that halves the data saves at most 25 MB/s of sending.
    advisor.afterChunk(0, 50 * MiB, 25 * MiB, 1000);
    expect(advisor.shouldProbe(1, 10 * MiB)).toBe(true);
    expect(advisor.shouldProbe(1, 30 * MiB)).toBe(false);
    expect(advisor.shouldProbe(1, null)).toBe(true);
  });
});

describe("flow control", () => {
  it("measures throughput over a window", () => {
    const meter = new RateMeter(5000);
    expect(meter.rate(0)).toBeNull();
    meter.add(1000, 0);
    meter.add(1000, 1000);
    expect(meter.rate(2000)).toBe(1000);
    // Samples older than the window no longer count.
    expect(meter.rate(5500)).toBeCloseTo((1000 * 1000) / 4500, 3);
    expect(meter.rate(60_000)).toBeNull();
  });

  it("raises concurrency while throughput grows and backs off when it drops", () => {
    const tuner = new ConcurrencyTuner(1, 8, 4);
    tuner.sample(10);
    expect(tuner.current).toBe(5);
    tuner.sample(12);
    expect(tuner.current).toBe(6);
    tuner.sample(12.2); // no clear gain: stay
    expect(tuner.current).toBe(6);
    tuner.sample(8); // worse: turn around
    expect(tuner.current).toBe(5);
    tuner.failure();
    expect(tuner.current).toBe(2);
    for (let i = 0; i < 20; i++) tuner.sample(100 * (i + 1));
    expect(tuner.current).toBe(8);
  });

  it("retries what is worth retrying and nothing else", async () => {
    expect(isRetryable(new TransferError("network", "x"))).toBe(true);
    expect(isRetryable(new ApiError(503, "UNAVAILABLE"))).toBe(true);
    expect(isRetryable(new ApiError(429, "RATE_LIMITED"))).toBe(true);
    expect(isRetryable(new ApiError(401, "TICKET_INVALID"))).toBe(false);
    expect(isRetryable(new TransferError("file_changed", "x"))).toBe(false);

    let calls = 0;
    const result = await withRetry(
      () => {
        calls += 1;
        if (calls < 3) return Promise.reject(new TransferError("network", "x"));
        return Promise.resolve("done");
      },
      { baseDelayMs: 1 },
    );
    expect(result).toBe("done");
    expect(calls).toBe(3);

    calls = 0;
    await expect(
      withRetry(
        () => {
          calls += 1;
          return Promise.reject(new ApiError(403, "LIMIT_BYTES"));
        },
        { baseDelayMs: 1 },
      ),
    ).rejects.toBeInstanceOf(ApiError);
    expect(calls).toBe(1);

    calls = 0;
    await expect(
      withRetry(
        () => {
          calls += 1;
          return Promise.reject(new TransferError("network", "x"));
        },
        { attempts: 3, baseDelayMs: 1, offlineGraceMs: 0 },
      ),
    ).rejects.toMatchObject({ code: "network" });
    expect(calls).toBe(3);
  });

  it("waits out a lost connection past its attempts, for a while", async () => {
    // Lost for about 30 ms: longer than three quick attempts take.
    let calls = 0;
    const back = Date.now() + 30;
    const result = await withRetry(
      () => {
        calls += 1;
        if (Date.now() < back) return Promise.reject(new TransferError("network", "offline"));
        return Promise.resolve("done");
      },
      { attempts: 3, baseDelayMs: 1, offlineGraceMs: 1000 },
    );
    expect(result).toBe("done");
    expect(calls).toBeGreaterThan(3);

    // A connection still lost when the grace has passed is given up on.
    const started = Date.now();
    await expect(
      withRetry(() => Promise.reject(new TransferError("network", "offline")), {
        attempts: 3,
        baseDelayMs: 1,
        offlineGraceMs: 40,
      }),
    ).rejects.toMatchObject({ code: "network" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(40);

    // Other errors keep to the number of attempts.
    calls = 0;
    await expect(
      withRetry(
        () => {
          calls += 1;
          return Promise.reject(new ApiError(503, "UNAVAILABLE"));
        },
        { attempts: 3, baseDelayMs: 1, offlineGraceMs: 10_000 },
      ),
    ).rejects.toBeInstanceOf(ApiError);
    expect(calls).toBe(3);
  });

  it("runs a queue with bounded concurrency and stops at the first failure", async () => {
    let active = 0;
    let peak = 0;
    const done: number[] = [];
    await runQueue(
      [0, 1, 2, 3, 4, 5, 6, 7],
      () => 3,
      async (item) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 2));
        active -= 1;
        done.push(item);
      },
      () => undefined,
    );
    expect(peak).toBe(3);
    expect(done).toHaveLength(8);

    let aborted = false;
    const started: number[] = [];
    await expect(
      runQueue(
        [0, 1, 2, 3, 4, 5],
        () => 1,
        (item) => {
          started.push(item);
          if (item === 2) return Promise.reject(new Error("boom"));
          return Promise.resolve();
        },
        () => (aborted = true),
      ),
    ).rejects.toThrow("boom");
    expect(aborted).toBe(true);
    expect(started).toEqual([0, 1, 2]);
  });
});

describe("file names from other participants", () => {
  it("lose anything that could leave the download folder", () => {
    expect(safeFileName("../../etc/passwd")).toBe(".._.._etc_passwd");
    expect(safeFileName("C:\\Windows\\system32\\cmd.exe")).toBe("C__Windows_system32_cmd.exe");
    expect(safeFileName("a\u0000b\nc")).toBe("a_b_c");
    expect(safeFileName("   ")).toBe("file");
    expect(safeFileName("..")).toBe("file");
    expect(safeFileName("report.pdf. ")).toBe("report.pdf");
  });

  it("keep readable names, including Vietnamese ones", () => {
    expect(safeFileName("Báo cáo quý 4 – bản cuối.pdf")).toBe("Báo cáo quý 4 – bản cuối.pdf");
    const decomposed = "ảnh.jpg".normalize("NFD");
    expect(safeFileName(decomposed)).toBe("ảnh.jpg".normalize("NFC"));
  });

  it("lose the characters used to disguise an extension", () => {
    // U+202E makes "exe.txt" render as "txt.exe" in many file managers.
    expect(safeFileName("invoice\u202Etxt.exe")).toBe("invoicetxt.exe");
    expect(isRiskyFileName("invoice\u202Etxt.exe")).toBe(true);
  });

  it("are shortened without losing the extension", () => {
    const long = `${"a".repeat(400)}.tar.gz`;
    const cleaned = safeFileName(long);
    expect(cleaned).toHaveLength(200);
    expect(cleaned.endsWith(".gz")).toBe(true);
  });

  it("are flagged when they name something that runs", () => {
    for (const name of [
      "setup.exe",
      "run.BAT",
      "macro.docm",
      "tool.dmg",
      "x.lnk",
      "a.b.js",
      "invoice.one",
      "setup.msc",
      "page.html",
      "drawing.svg",
      "disk.vhdx",
      "addin.xll",
      "start.command",
    ]) {
      expect(isRiskyFileName(name), name).toBe(true);
    }
    for (const name of ["photo.jpg", "notes.txt", "exe", "archive.zip", "report.exe.pdf"]) {
      expect(isRiskyFileName(name), name).toBe(false);
    }
  });

  it("lose characters that do not show, keeping the joiners scripts and emoji need", () => {
    expect(safeFileName("a\u0085b​c­d e؜f.txt")).toBe("abcdef.txt");
    expect(safeFileName("gia đình 👨‍👩‍👧.jpg")).toBe("gia đình 👨‍👩‍👧.jpg");
  });

  it("never hold a lone surrogate, nor a cut through a character", () => {
    expect(safeFileName("report\ud800.pdf")).toBe("report�.pdf");
    expect(() => encodeURIComponent(safeFileName("report\ud800.pdf"))).not.toThrow();
    const long = `${"😀".repeat(300)}.png`;
    const cleaned = safeFileName(long);
    expect(Array.from(cleaned)).toHaveLength(200);
    expect(cleaned.endsWith(".png")).toBe(true);
    expect(() => encodeURIComponent(cleaned)).not.toThrow();
  });

  it("do not name a Windows device", () => {
    for (const name of ["CON", "nul.txt", "Com1.log", "lpt9", "aux.tar.gz"]) {
      expect(safeFileName(name).startsWith("_"), name).toBe(true);
    }
    expect(safeFileName("console.txt")).toBe("console.txt");
  });
});

describe("device names from other devices", () => {
  it("show visible characters only, within a length", () => {
    expect(safeLabel("Chrome‮ · macOS​")).toBe("Chrome · macOS");
    expect(safeLabel(" a \n\t b ")).toBe("a b");
    expect(safeLabel("​‮")).toBe("?");
    expect(Array.from(safeLabel("ạ".repeat(200)))).toHaveLength(80);
  });
});
