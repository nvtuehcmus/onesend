import { describe, expect, it } from "vitest";

import type { GrantClaims } from "..";
import {
  decoySalt,
  hashIp,
  isClearanceValid,
  isTicketFor,
  mintTicket,
  signClearance,
  signGrant,
  ticketHash,
  verifyGrant,
} from "..";

const KEY = "a-signing-key";
const NOW = 1_800_000_000_000;

const claims: GrantClaims = {
  code: "12345678",
  uid: "ab".repeat(16),
  fileId: "cd".repeat(16),
  chunks: 4,
  maxBytes: 8 * 1024 * 1024 + 30,
  expiresAt: NOW + 600_000,
};

describe("upload grants", () => {
  it("verify with the key that signed them and carry their claims", async () => {
    const grant = await signGrant(KEY, claims);
    expect(await verifyGrant(KEY, grant, NOW)).toEqual(claims);
  });

  it("are refused after they expire", async () => {
    const grant = await signGrant(KEY, claims);
    expect(await verifyGrant(KEY, grant, claims.expiresAt - 1)).not.toBeNull();
    expect(await verifyGrant(KEY, grant, claims.expiresAt)).toBeNull();
  });

  it("are refused under another key, when altered, or when malformed", async () => {
    const grant = await signGrant(KEY, claims);
    expect(await verifyGrant("another-key", grant, NOW)).toBeNull();

    const [version, payload, signature] = grant.split(".");
    let newLast = "A";
    if (payload!.endsWith("A")) newLast = "B";
    const flipped = payload!.slice(0, -1) + newLast;
    expect(await verifyGrant(KEY, `${version}.${flipped}.${signature}`, NOW)).toBeNull();
    expect(await verifyGrant(KEY, `g2.${payload}.${signature}`, NOW)).toBeNull();
    expect(await verifyGrant(KEY, `${version}.${payload}`, NOW)).toBeNull();
    expect(await verifyGrant(KEY, `${version}.${payload}.${signature}.x`, NOW)).toBeNull();
    expect(await verifyGrant(KEY, `${version}.${payload}.!!!`, NOW)).toBeNull();
    expect(await verifyGrant(KEY, "", NOW)).toBeNull();
  });
});

describe("device tickets", () => {
  it("are valid for the session code they were minted for, and no other", async () => {
    const ticket = await mintTicket(KEY, "12345678");
    expect(await isTicketFor(KEY, "12345678", ticket)).toBe(true);
    expect(await isTicketFor(KEY, "12345679", ticket)).toBe(false);
    expect(await isTicketFor("another-key", "12345678", ticket)).toBe(false);
  });

  it("differ every time and hash to a stable value", async () => {
    const a = await mintTicket(KEY, "12345678");
    const b = await mintTicket(KEY, "12345678");
    expect(a).not.toBe(b);
    expect(await ticketHash(a)).toBe(await ticketHash(a));
    expect(await ticketHash(a)).not.toBe(await ticketHash(b));
    expect(await ticketHash(a)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("cannot be forged from the pieces of another token", async () => {
    const grant = await signGrant(KEY, claims);
    const [, payload, signature] = grant.split(".");
    // A grant's signature must not pass as a ticket's, even over the same text.
    expect(await isTicketFor(KEY, "12345678", `t1.${payload}.${signature}`)).toBe(false);
    expect(await isTicketFor(KEY, "12345678", "t1..")).toBe(false);
    expect(await isTicketFor(KEY, "12345678", "")).toBe(false);
  });
});

describe("clearance", () => {
  const NETWORK = "0123456789abcdef0123456789abcdef";

  it("is valid until it expires and cannot have its expiry moved", async () => {
    const value = await signClearance(KEY, NOW + 1000, NETWORK);
    expect(await isClearanceValid(KEY, value, NOW, NETWORK)).toBe(true);
    expect(await isClearanceValid(KEY, value, NOW + 1000, NETWORK)).toBe(false);

    const [version, , signature] = value.split(".");
    const moved = `${version}.${NOW + 999_999}.${signature}`;
    expect(await isClearanceValid(KEY, moved, NOW, NETWORK)).toBe(false);
    expect(await isClearanceValid("another-key", value, NOW, NETWORK)).toBe(false);
    expect(await isClearanceValid(KEY, "c2.abc.def", NOW, NETWORK)).toBe(false);
  });

  it("holds only on the network it was earned on", async () => {
    const value = await signClearance(KEY, NOW + 1000, NETWORK);
    expect(await isClearanceValid(KEY, value, NOW, "fedcba9876543210fedcba9876543210")).toBe(false);
  });
});

describe("decoys and address hashes", () => {
  it("give a stable 16-byte salt per code", async () => {
    const a = await decoySalt(KEY, "12345678");
    expect(a).toHaveLength(16);
    expect(await decoySalt(KEY, "12345678")).toEqual(a);
    expect(await decoySalt(KEY, "12345679")).not.toEqual(a);
  });

  it("hash an address to the same value under one key and a different one under another", async () => {
    const hash = await hashIp(KEY, "203.0.113.7");
    expect(hash).toMatch(/^[0-9a-f]{32}$/);
    expect(await hashIp(KEY, "203.0.113.7")).toBe(hash);
    expect(await hashIp(KEY, "203.0.113.8")).not.toBe(hash);
    expect(await hashIp("another-key", "203.0.113.7")).not.toBe(hash);
  });
});
