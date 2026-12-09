import { describe, expect, it } from "vitest";

import { equalBytes, randomBytes } from "../bytes";
import { ProtocolError } from "../errors";
import type { Argon2id, PasswordKdf } from "../kdf";
import { accessVerifier, deriveLinkAccess, deriveOpenKek, derivePasswordAccess } from "../kdf";
import { generateSessionKeyBytes } from "../keys";
import {
  createLinkSlot,
  createOpenSlot,
  createPasswordSlot,
  unwrapSessionKey,
  WRAPPED_KEY_BYTES,
} from "../slot";
import { argon2id, MIN_COST } from "./argon2";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof ProtocolError && error.code === code,
  );
}

describe("link slot", () => {
  it("lets the holder of the link secret prove access and unwrap the session key", async () => {
    const sessionKey = generateSessionKeyBytes();
    const { slot, linkSecret } = await createLinkSlot(sessionKey);

    expect(slot.kind).toBe("link");
    expect("kdf" in slot).toBe(false);
    expect(slot.wrappedKey.length).toBe(WRAPPED_KEY_BYTES);

    const { kek, accessToken } = await deriveLinkAccess(linkSecret);
    expect(equalBytes(await accessVerifier(accessToken), slot.verifier)).toBe(true);
    expect(equalBytes(await unwrapSessionKey(kek, slot.wrappedKey, "link"), sessionKey)).toBe(true);
  });

  it("gives another secret neither the verifier nor the key", async () => {
    const { slot } = await createLinkSlot(generateSessionKeyBytes());
    const stranger = await deriveLinkAccess(randomBytes(32));
    expect(equalBytes(await accessVerifier(stranger.accessToken), slot.verifier)).toBe(false);
    await expectCode(
      unwrapSessionKey(stranger.kek, slot.wrappedKey, "link"),
      "authentication_failed",
    );
  });
});

describe("open slot", () => {
  it("unwraps the session key with the secret the server hands over", async () => {
    const sessionKey = generateSessionKeyBytes();
    const slot = await createOpenSlot(sessionKey);

    expect(slot.kind).toBe("open");
    expect(slot.secret.length).toBe(32);
    expect(slot.wrappedKey.length).toBe(WRAPPED_KEY_BYTES);
    const kek = await deriveOpenKek(slot.secret);
    expect(equalBytes(await unwrapSessionKey(kek, slot.wrappedKey, "open"), sessionKey)).toBe(true);
  });

  it("gives another secret no key, and draws a fresh secret every time", async () => {
    const sessionKey = generateSessionKeyBytes();
    const a = await createOpenSlot(sessionKey);
    const b = await createOpenSlot(sessionKey);
    expect(equalBytes(a.secret, b.secret)).toBe(false);
    await expectCode(
      unwrapSessionKey(await deriveOpenKek(b.secret), a.wrappedKey, "open"),
      "authentication_failed",
    );
    await expectCode(deriveOpenKek(randomBytes(16)), "bad_argument");
  });

  it("binds a wrapped key to its slot kind", async () => {
    const slot = await createOpenSlot(generateSessionKeyBytes());
    const kek = await deriveOpenKek(slot.secret);
    await expectCode(unwrapSessionKey(kek, slot.wrappedKey, "link"), "authentication_failed");
  });
});

describe("password slot", () => {
  it("lets the right password prove access and unwrap the session key", async () => {
    const sessionKey = generateSessionKeyBytes();
    const slot = await createPasswordSlot("correct horse battery", sessionKey, argon2id, MIN_COST);

    expect(slot.kind).toBe("password");
    expect(slot.kdf).toMatchObject({ algorithm: "argon2id", ...MIN_COST });
    expect(slot.kdf.salt.length).toBe(16);

    const { kek, accessToken } = await derivePasswordAccess(
      "correct horse battery",
      slot.kdf,
      argon2id,
    );
    expect(equalBytes(await accessVerifier(accessToken), slot.verifier)).toBe(true);
    expect(equalBytes(await unwrapSessionKey(kek, slot.wrappedKey, "password"), sessionKey)).toBe(
      true,
    );
  });

  it("gives a wrong password neither the verifier nor the key", async () => {
    const slot = await createPasswordSlot(
      "correct horse battery",
      generateSessionKeyBytes(),
      argon2id,
      MIN_COST,
    );
    const wrong = await derivePasswordAccess("correct horse batterz", slot.kdf, argon2id);
    expect(equalBytes(await accessVerifier(wrong.accessToken), slot.verifier)).toBe(false);
    await expectCode(
      unwrapSessionKey(wrong.kek, slot.wrappedKey, "password"),
      "authentication_failed",
    );
  });

  it("derives the same keys however the diacritics were typed", async () => {
    const kdf: PasswordKdf = { algorithm: "argon2id", ...MIN_COST, salt: randomBytes(16) };
    const composed = "mật khẩu của tôi".normalize("NFC");
    const decomposed = composed.normalize("NFD");
    expect(composed).not.toBe(decomposed);

    const a = await derivePasswordAccess(composed, kdf, argon2id);
    const b = await derivePasswordAccess(decomposed, kdf, argon2id);
    expect(equalBytes(a.accessToken, b.accessToken)).toBe(true);
  });

  it("uses a fresh salt for every slot", async () => {
    const sessionKey = generateSessionKeyBytes();
    const a = await createPasswordSlot("same password", sessionKey, argon2id, MIN_COST);
    const b = await createPasswordSlot("same password", sessionKey, argon2id, MIN_COST);
    expect(equalBytes(a.kdf.salt, b.kdf.salt)).toBe(false);
    expect(equalBytes(a.verifier, b.verifier)).toBe(false);
  });

  it("binds a wrapped key to its slot kind", async () => {
    const slot = await createPasswordSlot(
      "correct horse battery",
      generateSessionKeyBytes(),
      argon2id,
      MIN_COST,
    );
    const { kek } = await derivePasswordAccess("correct horse battery", slot.kdf, argon2id);
    await expectCode(unwrapSessionKey(kek, slot.wrappedKey, "link"), "authentication_failed");
  });
});

describe("key-derivation parameters from the server", () => {
  const neverCalled: Argon2id = () => {
    throw new Error("Argon2id must not run with rejected parameters");
  };
  const good: PasswordKdf = { algorithm: "argon2id", ...MIN_COST, salt: randomBytes(16) };

  it("are refused when they would weaken or overload the client", async () => {
    const rejected: PasswordKdf[] = [
      { ...good, memoryKiB: 8 },
      { ...good, memoryKiB: MIN_COST.memoryKiB - 1 },
      { ...good, memoryKiB: 4 * 1024 * 1024 },
      { ...good, memoryKiB: 20000.5 },
      { ...good, passes: 1 },
      { ...good, passes: 1000 },
      { ...good, parallelism: 2 },
      { ...good, salt: randomBytes(8) },
      { ...good, salt: randomBytes(65) },
      { ...good, algorithm: "pbkdf2" as "argon2id" },
    ];
    for (const kdf of rejected) {
      await expectCode(derivePasswordAccess("password", kdf, neverCalled), "kdf_rejected");
    }
  });

  it("are checked against what Argon2id actually returned", async () => {
    const short: Argon2id = () => Promise.resolve(new Uint8Array(32));
    await expectCode(derivePasswordAccess("password", good, short), "bad_argument");
  });
});
