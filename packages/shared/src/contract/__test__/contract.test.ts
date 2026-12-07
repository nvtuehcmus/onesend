import {
  createLinkSlot,
  createOpenSlot,
  equalBytes,
  generateSessionKeyBytes,
  randomBytes,
} from "../../protocol";
import { describe, expect, it } from "vitest";

import {
  ApiErrorCode,
  ApiFailure,
  apiSuccess,
  CreateSessionRequest,
  DeleteFilesRequest,
  Donation,
  formatPassKey,
  GrantResponse,
  JoinRequest,
  JoinResponse,
  KeySlotWire,
  MAX_FILES_PER_DELETE,
  normalizePassKey,
  PASS_KEY_ALPHABET,
  PASS_KEY_LENGTH,
  routes,
  slotFromWire,
  slotToWire,
  Sponsor,
  SponsorId,
  Sponsorship,
} from "..";

describe("key slot on the wire", () => {
  it("round-trips a link slot through the schema", async () => {
    const { slot } = await createLinkSlot(generateSessionKeyBytes());
    const wire = KeySlotWire.parse(slotToWire(slot));
    const back = slotFromWire(wire);
    if (back.kind !== "link") throw new Error(`expected a link slot, got ${back.kind}`);
    expect(equalBytes(back.verifier, slot.verifier)).toBe(true);
    expect(equalBytes(back.wrappedKey, slot.wrappedKey)).toBe(true);
  });

  it("round-trips an open slot with the secret the server keeps", async () => {
    const slot = await createOpenSlot(generateSessionKeyBytes());
    const wire = KeySlotWire.parse(slotToWire(slot));
    if (wire.kind !== "open") throw new Error(`expected an open slot, got ${wire.kind}`);
    expect(Object.keys(wire).sort()).toEqual(["kind", "secret", "wrappedKey"]);
    const back = slotFromWire(wire);
    if (back.kind !== "open") throw new Error(`expected an open slot, got ${back.kind}`);
    expect(equalBytes(back.secret, slot.secret)).toBe(true);
    expect(equalBytes(back.wrappedKey, slot.wrappedKey)).toBe(true);
    expect(KeySlotWire.safeParse({ ...wire, secret: wire.secret.slice(2) }).success).toBe(false);
  });

  it("round-trips a password slot with its key-derivation parameters", () => {
    const slot = {
      kind: "password" as const,
      kdf: {
        algorithm: "argon2id" as const,
        memoryKiB: 65536,
        passes: 3,
        parallelism: 1,
        salt: randomBytes(16),
      },
      verifier: randomBytes(32),
      wrappedKey: randomBytes(61),
    };
    const back = slotFromWire(KeySlotWire.parse(slotToWire(slot)));
    if (back.kind !== "password") throw new Error(`expected a password slot, got ${back.kind}`);
    expect(back.kdf).toMatchObject({ algorithm: "argon2id", memoryKiB: 65536, passes: 3 });
    expect(equalBytes(back.kdf.salt, slot.kdf.salt)).toBe(true);
  });

  it("rejects slots with fields of the wrong size", async () => {
    const { slot } = await createLinkSlot(generateSessionKeyBytes());
    const wire = slotToWire(slot);
    expect(KeySlotWire.safeParse({ ...wire, verifier: wire.verifier.slice(1) }).success).toBe(
      false,
    );
    expect(KeySlotWire.safeParse({ ...wire, wrappedKey: `${wire.wrappedKey}A` }).success).toBe(
      false,
    );
    expect(KeySlotWire.safeParse({ ...wire, kind: "password" }).success).toBe(false);
    expect(CreateSessionRequest.safeParse({ slot: wire, burnAfterDownloads: 0 }).success).toBe(
      false,
    );
    expect(CreateSessionRequest.safeParse({ slot: wire, burnAfterDownloads: null }).success).toBe(
      true,
    );
  });
});

describe("entering a session on the wire", () => {
  it("lets an open session be entered without a token", () => {
    expect(JoinRequest.safeParse({}).success).toBe(true);
    expect(JoinRequest.safeParse({ accessToken: "A".repeat(43) }).success).toBe(true);
    expect(JoinRequest.safeParse({ accessToken: "A".repeat(42) }).success).toBe(false);
  });

  it("carries the secret with an open session's key, and only then", () => {
    const base = { wrappedKey: "A".repeat(82), ticket: "t", expiresAt: 1 };
    const secret = "B".repeat(43);
    expect(JoinResponse.safeParse({ ...base, kind: "open", secret }).success).toBe(true);
    expect(JoinResponse.safeParse({ ...base, kind: "open" }).success).toBe(false);
    expect(JoinResponse.safeParse({ ...base, kind: "password", secret }).success).toBe(false);
    expect(JoinResponse.safeParse({ ...base, kind: "password" }).success).toBe(true);
  });
});

describe("deleting several files", () => {
  it("takes from one file up to the limit, each by its id", () => {
    const id = (index: number) => index.toString(16).padStart(32, "0");
    const ids = (count: number) => Array.from({ length: count }, (_, index) => id(index));
    expect(DeleteFilesRequest.safeParse({ fileIds: [] }).success).toBe(false);
    expect(DeleteFilesRequest.safeParse({ fileIds: ids(1) }).success).toBe(true);
    expect(DeleteFilesRequest.safeParse({ fileIds: ids(MAX_FILES_PER_DELETE) }).success).toBe(true);
    expect(DeleteFilesRequest.safeParse({ fileIds: ids(MAX_FILES_PER_DELETE + 1) }).success).toBe(
      false,
    );
    expect(DeleteFilesRequest.safeParse({ fileIds: ["not-a-file-id"] }).success).toBe(false);
  });
});

describe("routes and error codes", () => {
  it("builds every session path under the session code", () => {
    expect(routes.join("12345678")).toBe("/api/sessions/12345678/join");
    expect(routes.deleteFiles("12345678")).toBe("/api/sessions/12345678/files/delete");
    expect(routes.chunk("12345678", "ab".repeat(16), 7)).toBe(
      `/api/sessions/12345678/files/${"ab".repeat(16)}/chunks/7`,
    );
  });

  it("uses unique error strings", () => {
    const codes = Object.values(ApiErrorCode);
    expect(new Set(codes).size).toBe(codes.length);
  });
});

describe("plan keys", () => {
  it("accept a key however it is typed", () => {
    const key = "K7QM2XVA9RTCHB4E0PZN";
    expect(normalizePassKey(key)).toBe(key);
    expect(normalizePassKey("k7qm-2xva-9rtc-hb4e-0pzn")).toBe(key);
    expect(normalizePassKey("  K7QM 2XVA 9RTC HB4E 0PZN ")).toBe(key);
    // Letters a person may confuse with digits are read as those digits.
    expect(normalizePassKey("K7QM-2XVA-9RTC-HB4E-OPZN")).toBe(key);
    expect(normalizePassKey("IIII-LLLL-0000-0000-0000")).toBe("11111111000000000000");
  });

  it("refuse what cannot be a key", () => {
    for (const text of [
      "",
      "K7QM-2XVA",
      "K7QM-2XVA-9RTC-HB4E-0PZN-1",
      "K7QM-2XVA-9RTC-HB4E-0PZU",
    ]) {
      expect(normalizePassKey(text), text).toBeNull();
    }
  });

  it("are shown in groups of four", () => {
    expect(formatPassKey("K7QM2XVA9RTCHB4E0PZN")).toBe("K7QM-2XVA-9RTC-HB4E-0PZN");
    expect(formatPassKey("k7q")).toBe("K7Q");
    expect(PASS_KEY_ALPHABET).toHaveLength(32);
    expect(PASS_KEY_LENGTH).toBe(20);
  });

  it("have stable error codes", () => {
    expect(ApiErrorCode.passUnpaid).toBe("PASS_UNPAID");
    expect(ApiErrorCode.passExpired).toBe("PASS_EXPIRED");
    expect(routes.passDeviceRevoke("abc")).toBe("/api/pass/devices/abc/revoke");
  });
});

describe("sponsor on the wire", () => {
  const sponsor = { id: "acme-2026-12", name: "ACME", url: "https://acme.example/?utm_source=x" };

  it("accepts a sponsor whose link is https", () => {
    expect(Sponsor.parse(sponsor)).toEqual(sponsor);
    expect(routes.sponsorLogo("acme-2026-12")).toBe("/api/sponsors/acme-2026-12/logo");
  });

  it("refuses a link that is not https, including script addresses", () => {
    for (const url of [
      "http://acme.example/",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//acme.example/",
      "/relative",
      "https://",
      `https://acme.example/${"a".repeat(500)}`,
    ]) {
      expect(Sponsor.safeParse({ ...sponsor, url }).success, url).toBe(false);
    }
  });

  it("allows an https or mailto contact, nothing else", () => {
    const none = { sponsor: null, donation: null };
    expect(Sponsorship.parse({ ...none, contact: "mailto:a@b.example" }).contact).toBe(
      "mailto:a@b.example",
    );
    expect(Sponsorship.safeParse({ ...none, contact: "javascript:x" }).success).toBe(false);
    expect(Sponsorship.safeParse({ ...none, contact: "tel:+84123" }).success).toBe(false);
  });

  it("takes a donation account a VietQR code can name, and content a bank keeps as it is", () => {
    const donation = {
      bankName: "MB",
      bankBin: "970422",
      accountNumber: "0123456789",
      accountName: "NGUYEN VAN A",
      memo: "UNG HO ONESEND",
    };
    expect(Sponsorship.parse({ sponsor: null, contact: null, donation }).donation).toEqual(
      donation,
    );
    for (const wrong of [
      { bankBin: "97042" },
      { accountNumber: "0123-456" },
      { accountName: "" },
      { memo: "" },
      { memo: "Ủng hộ onesend" },
      { memo: "x".repeat(26) },
    ]) {
      expect(Donation.safeParse({ ...donation, ...wrong }).success, JSON.stringify(wrong)).toBe(
        false,
      );
    }
  });

  it("keeps ids to lowercase letters, digits and inner dashes", () => {
    for (const id of ["a", "acme", "acme-2026-12", "a".repeat(40)]) {
      expect(SponsorId.safeParse(id).success, id).toBe(true);
    }
    for (const id of ["", "-acme", "acme-", "ACME", "acme_1", "acme/../x", "a".repeat(41)]) {
      expect(SponsorId.safeParse(id).success, id).toBe(false);
    }
  });
});

describe("the answer envelope", () => {
  const meta = { requestId: "a1b2c3d4", timestamp: "2026-12-04T00:00:00.000Z" };

  it("names every error code in SCREAMING_SNAKE_CASE, as StepX does", () => {
    for (const code of Object.values(ApiErrorCode)) expect(code).toMatch(/^[A-Z]+(?:_[A-Z]+)*$/);
    expect(new Set(Object.values(ApiErrorCode)).size).toBe(Object.values(ApiErrorCode).length);
  });

  it("reads a success with its data, and a refusal with its code", () => {
    const grant = apiSuccess(GrantResponse).parse({
      success: true,
      data: { grant: "g", grantExpiresAt: 1 },
      meta,
    });
    expect(grant.data).toEqual({ grant: "g", grantExpiresAt: 1 });
    const refusal = ApiFailure.parse({
      success: false,
      error: { code: ApiErrorCode.rateLimited, message: "Too many requests.", retryable: true },
      meta,
    });
    expect(refusal.error.code).toBe("RATE_LIMITED");
    // An answer that is not in the envelope is not taken for one.
    expect(apiSuccess(GrantResponse).safeParse({ grant: "g", grantExpiresAt: 1 }).success).toBe(
      false,
    );
    expect(ApiFailure.safeParse({ error: "RATE_LIMITED" }).success).toBe(false);
  });
});
