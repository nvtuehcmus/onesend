import type { Limits } from "@onesend/shared/contract";
import { CHUNK_OVERHEAD_BYTES } from "@onesend/shared/protocol";
import { describe, expect, it } from "vitest";

import type { NoteStats } from "../session.policy";
import {
  afterFailedAttempt,
  afterSuccessfulAttempt,
  checkDeclaration,
  checkNoteWrite,
  downloadsLeft,
  EMPTY_BUDGET,
  isAccessBlocked,
  isSealedSizeAcceptable,
  NOTE_LOG,
  OPEN_ACCESS,
  purgeBackoffMs,
  reservedBytes,
  sealedChunkBound,
  SESSION_CEILINGS,
  settleTime,
  takeNoteWrite,
  takeSignal,
  wantsSnapshot,
} from "../session.policy";

const MiB = 1024 * 1024;
const CHUNK = 8 * MiB;

const rules = {
  lockoutSteps: [
    { failures: 5, seconds: 60 },
    { failures: 10, seconds: 900 },
  ],
  lockoutHardFailures: 20,
};

function fail(times: number, start = OPEN_ACCESS, now = 1_000_000) {
  let access = start;
  for (let i = 0; i < times; i++) access = afterFailedAttempt(access, rules, now);
  return access;
}

describe("wrong attempts", () => {
  it("cost nothing for the first four", () => {
    const access = fail(4);
    expect(access).toMatchObject({ streak: 4, failedSinceReview: 4, hardBlocked: false });
    expect(isAccessBlocked(access, 1_000_000)).toBe(false);
  });

  it("pause entry for a minute from the fifth in a row", () => {
    const access = fail(5);
    expect(isAccessBlocked(access, 1_000_000 + 59_000)).toBe(true);
    expect(isAccessBlocked(access, 1_000_000 + 60_000)).toBe(false);
  });

  it("pause entry for fifteen minutes from the tenth in a row", () => {
    const access = fail(10);
    expect(isAccessBlocked(access, 1_000_000 + 899_000)).toBe(true);
    expect(isAccessBlocked(access, 1_000_000 + 900_000)).toBe(false);
  });

  it("close entry for good at the hard limit, whatever the clock says", () => {
    const access = fail(20);
    expect(access.hardBlocked).toBe(true);
    expect(isAccessBlocked(access, Number.MAX_SAFE_INTEGER)).toBe(true);
  });

  it("keep counting towards the hard limit across successful entries", () => {
    let access = fail(4);
    access = afterSuccessfulAttempt(access);
    expect(access).toMatchObject({ streak: 0, failedSinceReview: 4 });
    // A new streak starts, so the next four are free again, but the total grows.
    access = fail(4, access);
    expect(isAccessBlocked(access, 1_000_000)).toBe(false);
    expect(access.failedSinceReview).toBe(8);
  });

  it("do not shorten a pause that is already running", () => {
    const paused = fail(10);
    const noSteps = { lockoutSteps: [], lockoutHardFailures: 99 };
    const after = afterFailedAttempt(paused, noSteps, 1_000_000);
    expect(after.blockedUntil).toBe(paused.blockedUntil);
  });
});

describe("declaring a file", () => {
  const limits: Limits = { maxSessionBytes: 100 * MiB };
  const empty = { bytes: 0, files: 0 };
  const ceilings = { files: 3 };

  it("accepts a file whose chunk count matches its size", () => {
    expect(
      checkDeclaration({ size: 20 * MiB, chunkSize: CHUNK, chunks: 3 }, limits, empty),
    ).toBeNull();
    expect(checkDeclaration({ size: 0, chunkSize: CHUNK, chunks: 1 }, limits, empty)).toBeNull();
  });

  it("refuses a chunk count that does not follow from the size", () => {
    for (const chunks of [2, 4]) {
      expect(checkDeclaration({ size: 20 * MiB, chunkSize: CHUNK, chunks }, limits, empty)).toBe(
        "BAD_REQUEST",
      );
    }
    expect(checkDeclaration({ size: 10, chunkSize: 1000, chunks: 1 }, limits, empty)).toBe(
      "BAD_REQUEST",
    );
  });

  it("lets one file take all the space, and no more than what is left", () => {
    expect(
      checkDeclaration({ size: 90 * MiB, chunkSize: CHUNK, chunks: 12 }, limits, empty),
    ).toBeNull();
    expect(checkDeclaration({ size: 101 * MiB, chunkSize: CHUNK, chunks: 13 }, limits, empty)).toBe(
      "LIMIT_BYTES",
    );
    expect(
      checkDeclaration({ size: 20 * MiB, chunkSize: CHUNK, chunks: 3 }, limits, {
        bytes: 81 * MiB,
        files: 1,
      }),
    ).toBe("LIMIT_BYTES");
  });

  it("stops at the safety ceiling of files, far above any real session", () => {
    const declaration = { size: 1, chunkSize: CHUNK, chunks: 1 };
    expect(checkDeclaration(declaration, limits, { bytes: 0, files: 2 }, ceilings)).toBeNull();
    expect(checkDeclaration(declaration, limits, { bytes: 0, files: 3 }, ceilings)).toBe(
      "LIMIT_FILES",
    );
    expect(SESSION_CEILINGS.files).toBeGreaterThanOrEqual(10_000);
  });

  it("reserves the plaintext size plus the overhead of every chunk", () => {
    expect(reservedBytes(20 * MiB, 3)).toBe(20 * MiB + 3 * CHUNK_OVERHEAD_BYTES);
    // Exactly at the limit is allowed; one byte over is not.
    const exact = { ...limits, maxSessionBytes: reservedBytes(20 * MiB, 3) };
    expect(
      checkDeclaration({ size: 20 * MiB, chunkSize: CHUNK, chunks: 3 }, exact, empty),
    ).toBeNull();
    expect(
      checkDeclaration({ size: 20 * MiB, chunkSize: CHUNK, chunks: 3 }, exact, {
        bytes: 1,
        files: 0,
      }),
    ).toBe("LIMIT_BYTES");
  });
});

describe("sealed chunk sizes", () => {
  const file = { size: 20 * MiB, chunkSize: CHUNK, chunks: 3 };

  it("bound full chunks by the chunk size and the last chunk by what is left", () => {
    expect(sealedChunkBound(file, 0)).toBe(CHUNK + CHUNK_OVERHEAD_BYTES);
    expect(sealedChunkBound(file, 2)).toBe(4 * MiB + CHUNK_OVERHEAD_BYTES);
  });

  it("accept anything between an empty sealed chunk and the bound", () => {
    expect(isSealedSizeAcceptable(file, 0, CHUNK_OVERHEAD_BYTES)).toBe(true);
    expect(isSealedSizeAcceptable(file, 0, CHUNK + CHUNK_OVERHEAD_BYTES)).toBe(true);
    expect(isSealedSizeAcceptable(file, 2, 4 * MiB + CHUNK_OVERHEAD_BYTES)).toBe(true);
  });

  it("reject sizes and indexes outside the file", () => {
    expect(isSealedSizeAcceptable(file, 0, CHUNK_OVERHEAD_BYTES - 1)).toBe(false);
    expect(isSealedSizeAcceptable(file, 0, CHUNK + CHUNK_OVERHEAD_BYTES + 1)).toBe(false);
    expect(isSealedSizeAcceptable(file, 2, 4 * MiB + CHUNK_OVERHEAD_BYTES + 1)).toBe(false);
    expect(isSealedSizeAcceptable(file, 3, 100)).toBe(false);
    expect(isSealedSizeAcceptable(file, -1, 100)).toBe(false);
    expect(isSealedSizeAcceptable(file, 0.5, 100)).toBe(false);
  });
});

describe("downloads", () => {
  it("have no limit but the owner's burn-after setting", () => {
    expect(downloadsLeft(null, 0)).toBe(Number.POSITIVE_INFINITY);
    expect(downloadsLeft(null, 1_000_000)).toBe(Number.POSITIVE_INFINITY);
    expect(downloadsLeft(3, 1)).toBe(2);
    expect(downloadsLeft(3, 5)).toBe(0);
  });
});

describe("purge timing", () => {
  it("waits for the last grant to expire, plus a margin, before the final check", () => {
    expect(settleTime(1_000_000, { grantTtlSeconds: 600, purgeSettleSeconds: 300 })).toBe(
      1_000_000 + 900_000,
    );
  });

  it("backs off from two seconds to at most five minutes", () => {
    expect(purgeBackoffMs(0)).toBe(2_000);
    expect(purgeBackoffMs(1)).toBe(4_000);
    expect(purgeBackoffMs(5)).toBe(64_000);
    expect(purgeBackoffMs(8)).toBe(300_000);
    expect(purgeBackoffMs(1000)).toBe(300_000);
  });
});

describe("budgets", () => {
  it("allow a fixed number of actions per window, then start again", () => {
    let budget = EMPTY_BUDGET;
    for (let i = 0; i < 60; i++) {
      const spent = takeNoteWrite(budget, 1_000_000);
      expect(spent.allowed).toBe(true);
      budget = spent.state;
    }
    expect(takeNoteWrite(budget, 1_009_999).allowed).toBe(false);
    expect(takeNoteWrite(budget, 1_010_000).allowed).toBe(true);

    let signals = EMPTY_BUDGET;
    for (let i = 0; i < 120; i++) signals = takeSignal(signals, 5_000_000).state;
    expect(takeSignal(signals, 5_059_999).allowed).toBe(false);
    expect(takeSignal(signals, 5_060_000).allowed).toBe(true);
  });
});

describe("the shared note's log", () => {
  const SMALLEST = 1 + 12 + 256 + 16;
  const empty: NoteStats = {
    last: 0,
    entries: 0,
    bytes: 0,
    updates: 0,
    updateBytes: 0,
    covers: 0,
    garbageBytes: 0,
  };
  const update = (size = SMALLEST) => ({ kind: "update" as const, covers: 0, size });
  const snapshot = (covers: number, size = SMALLEST) => ({
    kind: "snapshot" as const,
    covers,
    size,
  });

  it("takes sealed messages from the smallest one to 1 MiB", () => {
    expect(checkNoteWrite(update(), empty)).toBeNull();
    expect(checkNoteWrite(update(MiB), empty)).toBeNull();
    expect(checkNoteWrite(update(SMALLEST - 1), empty)).toBe("BAD_REQUEST");
    expect(checkNoteWrite(update(MiB + 1), empty)).toBe("BAD_REQUEST");
    expect(checkNoteWrite(snapshot(1, MiB + 1), { ...empty, last: 1 })).toBe("BAD_REQUEST");
  });

  it("takes no more edits once full, in entries or in bytes", () => {
    const full = { ...empty, last: 600, entries: NOTE_LOG.maxEntries };
    expect(checkNoteWrite(update(), full)).toBe("NOTE_FULL");
    const heavy = { ...empty, last: 10, entries: 10, bytes: NOTE_LOG.maxBytes - SMALLEST + 1 };
    expect(checkNoteWrite(update(), heavy)).toBe("NOTE_FULL");
    // A snapshot is how a full log shrinks, so it is still taken.
    expect(checkNoteWrite(snapshot(600), full)).toBeNull();
  });

  it("takes a snapshot only if it merges more than the last one, and nothing beyond the log", () => {
    const stats = { ...empty, last: 10, entries: 4, covers: 6 };
    expect(checkNoteWrite(snapshot(7), stats)).toBeNull();
    expect(checkNoteWrite(snapshot(10), stats)).toBeNull();
    for (const covers of [6, 5, 11, 0, 7.5]) {
      expect(checkNoteWrite(snapshot(covers), stats), String(covers)).toBe("NOTE_STALE");
    }
  });

  it("makes a snapshot wait while what earlier ones replaced still waits for deletion", () => {
    const stats = { ...empty, last: 10, entries: 4, bytes: MiB, covers: 6 };
    expect(checkNoteWrite(snapshot(10), stats)).toBeNull();
    const waiting = { ...stats, garbageBytes: NOTE_LOG.maxGarbageBytes - MiB + 1 };
    expect(checkNoteWrite(snapshot(10), waiting)).toBe("RATE_LIMITED");
  });

  it("asks for a snapshot after 64 edits or 256 KiB of them", () => {
    expect(wantsSnapshot({ ...empty, updates: 63, updateBytes: 63 * SMALLEST })).toBe(false);
    expect(wantsSnapshot({ ...empty, updates: 64, updateBytes: 64 * SMALLEST })).toBe(true);
    expect(wantsSnapshot({ ...empty, updates: 2, updateBytes: 256 * 1024 })).toBe(true);
  });
});
