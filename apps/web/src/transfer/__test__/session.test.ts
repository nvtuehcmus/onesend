import type {
  AccessInfoResponse,
  CreateSessionRequest,
  CreateSessionResponse,
  JoinResponse,
  ReplaceSlotRequest,
} from "@onesend/shared/contract";
import { slotFromWire, SlotResponse, slotToWire } from "@onesend/shared/contract";
import type { Argon2id, Bytes, KeySlot } from "@onesend/shared/protocol";
import {
  accessVerifier,
  buildShareLink,
  concat,
  createOpenSlot,
  deriveMetaKey,
  equalBytes,
  generateFileId,
  generateSessionKeyBytes,
  openFileMeta,
  parseLinkSecret,
  sealFileMeta,
  sha256,
  toBase64Url,
} from "@onesend/shared/protocol";
import { describe, expect, it } from "vitest";

import { ApiError } from "../errors";
import type { SessionApi, SessionHandle, SlotApi } from "../session";
import {
  changeEntry,
  createSession,
  CurrentPasswordError,
  enterSession,
  LinkRequiredError,
} from "../session";

/** Stands in for Argon2id: deterministic, 64 bytes, and fast. Not a password hash. */
const fakeArgon2id: Argon2id = async ({ password, salt }) =>
  concat(await sha256(concat(password, salt)), await sha256(concat(salt, password)));

const neverArgon2id: Argon2id = () => {
  throw new Error("no password should be derived for this session");
};

/** The server's part of creating, entering and changing the way in, as the session object plays it. */
class FakeSessions implements SessionApi, SlotApi {
  readonly slots = new Map<string, KeySlot>();
  /** How many times a slot was replaced. */
  replaced = 0;
  /** The access token each join presented: null when the code alone was sent. */
  readonly presented: (string | null)[] = [];

  createSession(request: CreateSessionRequest): Promise<CreateSessionResponse> {
    const code = String(10_000_000 + this.slots.size);
    this.slots.set(code, slotFromWire(request.slot));
    return Promise.resolve({
      code,
      ticket: `owner-${code}`,
      expiresAt: Date.now() + 86_400_000,
      planId: "free",
      limits: {
        maxSessionBytes: 1,
        maxFileBytes: 1,
        maxFiles: 1,
        maxDevices: 5,
        maxDownloads: 1,
      },
    });
  }

  accessInfo(code: string): Promise<AccessInfoResponse> {
    const slot = this.slots.get(code);
    if (slot?.kind === "password") {
      return Promise.resolve({
        kind: "password",
        kdf: { ...slot.kdf, salt: toBase64Url(slot.kdf.salt) },
      });
    }
    return Promise.resolve({ kind: slot?.kind ?? "open" });
  }

  slot(code: string): Promise<SlotResponse> {
    return Promise.resolve(SlotResponse.parse(slotToWire(this.slots.get(code)!)));
  }

  replaceSlot(code: string, _ticket: string, request: ReplaceSlotRequest): Promise<void> {
    this.slots.set(code, slotFromWire(request.slot));
    this.replaced += 1;
    return Promise.resolve();
  }

  async join(code: string, accessToken: Bytes | null, ticket?: string): Promise<JoinResponse> {
    if (accessToken === null) this.presented.push(null);
    else this.presented.push(toBase64Url(accessToken));
    const slot = this.slots.get(code);
    const base = { ticket: ticket ?? `member-${code}`, expiresAt: Date.now() + 86_400_000 };
    if (slot?.kind === "open") {
      return {
        ...base,
        kind: "open",
        wrappedKey: toBase64Url(slot.wrappedKey),
        secret: toBase64Url(slot.secret),
      };
    }
    if (
      slot &&
      accessToken !== null &&
      equalBytes(await accessVerifier(accessToken), slot.verifier)
    ) {
      return { ...base, kind: slot.kind, wrappedKey: toBase64Url(slot.wrappedKey) };
    }
    throw new ApiError(401, "ACCESS_DENIED");
  }
}

/** Whether two devices hold the same session key: one seals a record, the other opens it. */
async function sameKey(a: SessionHandle, b: SessionHandle): Promise<boolean> {
  const fileId = generateFileId();
  const meta = { name: "a.txt", type: "", size: 1, modified: null, chunkSize: 65_536 };
  const sealed = await sealFileMeta(await deriveMetaKey(a.sessionKey), fileId, meta);
  const opened = await openFileMeta(await deriveMetaKey(b.sessionKey), fileId, sealed);
  return opened.name === meta.name;
}

describe("a session without a password", () => {
  it("is created open, and its code alone lets another device in with the same key", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, { mode: "open", argon2id: neverArgon2id });
    expect(owner.kind).toBe("open");
    expect(owner.linkSecret).toBeNull();

    const member = await enterSession(api, owner.code, { open: true });
    expect(member.kind).toBe("open");
    expect(member.role).toBe("member");
    expect(api.presented).toEqual([null]);
    expect(await sameKey(owner, member)).toBe(true);
  });

  it("needs no password: one typed anyway is neither derived nor sent", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, { mode: "open", argon2id: neverArgon2id });
    const member = await enterSession(api, owner.code, {
      password: "typed for nothing",
      argon2id: neverArgon2id,
    });
    expect(api.presented).toEqual([null]);
    expect(await sameKey(owner, member)).toBe(true);
  });
});

describe("a session with a password", () => {
  it("lets in the right password only", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, {
      mode: "password",
      password: "a long one",
      argon2id: fakeArgon2id,
    });
    expect(owner.kind).toBe("password");

    const member = await enterSession(api, owner.code, {
      password: "a long one",
      argon2id: fakeArgon2id,
    });
    expect(await sameKey(owner, member)).toBe(true);

    await expect(
      enterSession(api, owner.code, { password: "a wrong one", argon2id: fakeArgon2id }),
    ).rejects.toBeInstanceOf(ApiError);
    // The code alone is no way in.
    await expect(enterSession(api, owner.code, { open: true })).rejects.toBeInstanceOf(ApiError);
  });
});

describe("an end-to-end session", () => {
  it("is entered with the secret of its share link, which the server never gets", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, { mode: "link", argon2id: neverArgon2id });
    expect(owner.kind).toBe("link");
    expect(owner.linkSecret).toHaveLength(32);

    // The secret travels after `#`, the part of a link browsers never send.
    const link = buildShareLink("https://onesend.example", owner.code, owner.linkSecret!);
    const [address, fragment] = link.split("#");
    expect(address).toBe(`https://onesend.example/s/${owner.code}`);
    const secret = parseLinkSecret(`#${fragment}`);
    expect(secret).toEqual(owner.linkSecret);

    const member = await enterSession(api, owner.code, { linkSecret: secret! });
    expect(member.kind).toBe("link");
    expect(await sameKey(owner, member)).toBe(true);
    // Only the access token went to the server, never the secret.
    expect(api.presented).toHaveLength(1);
    expect(api.presented[0]).not.toBe(fragment!.slice("k=".length));
  });

  it("opens neither with its code alone nor with a password", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, { mode: "link", argon2id: neverArgon2id });
    await expect(enterSession(api, owner.code, { open: true })).rejects.toBeInstanceOf(ApiError);
    await expect(
      enterSession(api, owner.code, { password: "a guess", argon2id: neverArgon2id }),
    ).rejects.toBeInstanceOf(LinkRequiredError);
  });
});

describe("changing how a session is entered", () => {
  const withPassword = (password: string) => ({ password, argon2id: fakeArgon2id });

  it("gives an open session a password, and keeps its key", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, { mode: "open", argon2id: neverArgon2id });
    const password = "a long one";
    await changeEntry(api, owner, { mode: "password", password }, { argon2id: fakeArgon2id });

    await expect(enterSession(api, owner.code, { open: true })).rejects.toBeInstanceOf(ApiError);
    const member = await enterSession(api, owner.code, withPassword(password));
    expect(member.kind).toBe("password");
    expect(await sameKey(owner, member)).toBe(true);
  });

  it("gives an end-to-end session a password in place of its link", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, { mode: "link", argon2id: neverArgon2id });
    const password = "a long one";
    await changeEntry(api, owner, { mode: "password", password }, { argon2id: fakeArgon2id });

    await expect(
      enterSession(api, owner.code, { linkSecret: owner.linkSecret! }),
    ).rejects.toBeInstanceOf(ApiError);
    const member = await enterSession(api, owner.code, withPassword(password));
    expect(await sameKey(owner, member)).toBe(true);
  });

  it("changes or removes a password only with that password", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, { mode: "password", ...withPassword("the first one") });
    for (const currentPassword of [undefined, "", "not the one"]) {
      await expect(
        changeEntry(api, owner, { mode: "open" }, { argon2id: fakeArgon2id, currentPassword }),
      ).rejects.toBeInstanceOf(CurrentPasswordError);
    }
    // Found out here: the server was asked to change nothing, nor to check a password.
    expect(api.replaced).toBe(0);
    expect(api.presented).toEqual([]);

    await changeEntry(
      api,
      owner,
      { mode: "password", password: "the second one" },
      { argon2id: fakeArgon2id, currentPassword: "the first one" },
    );
    await expect(
      enterSession(api, owner.code, withPassword("the first one")),
    ).rejects.toBeInstanceOf(ApiError);
    const second = await enterSession(api, owner.code, withPassword("the second one"));
    expect(await sameKey(owner, second)).toBe(true);

    await changeEntry(
      api,
      owner,
      { mode: "open" },
      { argon2id: fakeArgon2id, currentPassword: "the second one" },
    );
    const third = await enterSession(api, owner.code, { open: true });
    expect(third.kind).toBe("open");
    expect(await sameKey(owner, third)).toBe(true);
  });

  it("never wraps a key of the server's in place of the session's", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, { mode: "link", argon2id: neverArgon2id });
    // The server says the session is open, with a key it knows.
    api.slots.set(owner.code, await createOpenSlot(generateSessionKeyBytes()));
    await expect(
      changeEntry(
        api,
        owner,
        { mode: "password", password: "a long one" },
        { argon2id: fakeArgon2id },
      ),
    ).rejects.toThrow("does not hold this session's key");
    expect(api.replaced).toBe(0);
  });

  it("lets a device in again as the device it was", async () => {
    const api = new FakeSessions();
    const owner = await createSession(api, { mode: "open", argon2id: neverArgon2id });
    const before = await enterSession(api, owner.code, { open: true });
    const password = "a long one";
    await changeEntry(api, owner, { mode: "password", password }, { argon2id: fakeArgon2id });
    const after = await enterSession(api, owner.code, withPassword(password), "its own ticket");
    expect(after.ticket).toBe("its own ticket");
    expect(await sameKey(before, after)).toBe(true);
  });
});
