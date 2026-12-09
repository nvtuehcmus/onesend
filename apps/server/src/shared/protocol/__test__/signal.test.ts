import { beforeAll, describe, expect, it } from "vitest";

import { randomBytes } from "../bytes";
import { PEER_ID_BYTES } from "../constants";
import { ProtocolError } from "../errors";
import { deriveSignalKey, generateSessionKeyBytes, importSessionKey } from "../keys";
import { openSignal, sealSignal } from "../signal";

async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof ProtocolError && error.code === code,
  );
}

describe("signalling messages", () => {
  let signalKey: CryptoKey;
  const alice = randomBytes(PEER_ID_BYTES);
  const bob = randomBytes(PEER_ID_BYTES);
  const carol = randomBytes(PEER_ID_BYTES);
  const message = { kind: "offer", sdp: "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\n" };

  beforeAll(async () => {
    signalKey = await deriveSignalKey(await importSessionKey(generateSessionKeyBytes()));
  });

  it("round-trip between the two connections they are bound to", async () => {
    const sealed = await sealSignal(signalKey, alice, bob, message);
    expect(await openSignal(signalKey, alice, bob, sealed)).toEqual(message);
  });

  it("cannot be passed to another connection, turned around, or opened with another key", async () => {
    const sealed = await sealSignal(signalKey, alice, bob, message);
    await expectCode(openSignal(signalKey, alice, carol, sealed), "authentication_failed");
    await expectCode(openSignal(signalKey, carol, bob, sealed), "authentication_failed");
    await expectCode(openSignal(signalKey, bob, alice, sealed), "authentication_failed");

    const otherKey = await deriveSignalKey(await importSessionKey(generateSessionKeyBytes()));
    await expectCode(openSignal(otherKey, alice, bob, sealed), "authentication_failed");
  });

  it("detect any change", async () => {
    const sealed = await sealSignal(signalKey, alice, bob, message);
    for (const index of [1, 13, sealed.length - 1]) {
      const changed = sealed.slice();
      changed[index] = changed[index]! ^ 0x01;
      await expectCode(openSignal(signalKey, alice, bob, changed), "authentication_failed");
    }
  });

  it("refuse impossible sizes and ids", async () => {
    await expectCode(openSignal(signalKey, alice, bob, new Uint8Array(10)), "bad_format");
    await expectCode(
      sealSignal(signalKey, alice, bob, { sdp: "x".repeat(13 * 1024) }),
      "bad_argument",
    );
    await expectCode(sealSignal(signalKey, alice.subarray(1), bob, message), "bad_argument");
  });
});
