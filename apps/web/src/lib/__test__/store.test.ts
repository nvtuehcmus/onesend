import { generateSessionKeyBytes, importSessionKey } from "@onesend/shared/protocol";
import { describe, expect, it } from "vitest";

import type { SessionHandle } from "../../transfer";
import { acceptNotice, forgetSession, loadSession, saveSession } from "../store";

// Node has no IndexedDB: like some apps' own web views, it stores nothing.
describe("a session the browser cannot store", () => {
  it("is held until it is forgotten or the page goes", async () => {
    const handle: SessionHandle = {
      code: "12345678",
      ticket: "t1.nonce.signature",
      role: "owner",
      kind: "open",
      sessionKey: await importSessionKey(generateSessionKeyBytes()),
      linkSecret: null,
      expiresAt: Date.now() + 60_000,
    };
    await saveSession(handle);
    expect(await loadSession(handle.code)).toEqual({ handle, noticeAccepted: false });

    await acceptNotice(handle.code);
    expect(await loadSession(handle.code)).toEqual({ handle, noticeAccepted: true });

    await forgetSession(handle.code).catch(() => undefined);
    expect(await loadSession(handle.code).catch(() => null)).toBeNull();
  });
});
