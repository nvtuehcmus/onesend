import type { Limits } from "@onesend/server/contract";
import { slotToWire } from "@onesend/server/contract";
import type {
  AccessKeys,
  Argon2id,
  Argon2idCost,
  Bytes,
  KeySlot,
  OpenSlot,
  PasswordSlot,
  SessionKey,
  SlotKind,
} from "@onesend/server/protocol";
import {
  createLinkSlot,
  createOpenSlot,
  createPasswordSlot,
  deriveLinkAccess,
  deriveNoteKey,
  deriveOpenKek,
  derivePasswordAccess,
  fromBase64Url,
  generateSessionKeyBytes,
  importSessionKey,
  openNote,
  ProtocolError,
  sealNote,
  unwrapSessionKey,
} from "@onesend/server/protocol";

import type { ApiClient } from "./api";

export type SessionApi = Pick<ApiClient, "createSession" | "accessInfo" | "join">;

export type SlotApi = Pick<ApiClient, "slot" | "replaceSlot">;

export interface SessionHandle {
  code: string;
  ticket: string;
  role: "owner" | "member";
  kind: SlotKind;
  sessionKey: SessionKey;
  linkSecret: Bytes | null;
  expiresAt: number;
}

export type SessionMode =
  { mode: "open" } | { mode: "password"; password: string } | { mode: "link" };

export type CreateOptions = SessionMode & {
  argon2id: Argon2id;
  cost?: Argon2idCost;
  burnAfterDownloads?: number | null;
  membersEdit?: boolean;
  passToken?: string | null;
};

export async function createSession(
  api: SessionApi,
  options: CreateOptions,
): Promise<SessionHandle & { limits: Limits }> {
  const raw = generateSessionKeyBytes();
  try {
    let slot: KeySlot;
    let linkSecret: Bytes | null = null;
    if (options.mode === "password") {
      slot = await createPasswordSlot(options.password, raw, options.argon2id, options.cost);
    } else if (options.mode === "link") {
      const made = await createLinkSlot(raw);
      slot = made.slot;
      linkSecret = made.linkSecret;
    } else {
      slot = await createOpenSlot(raw);
    }
    const created = await api.createSession(
      {
        slot: slotToWire(slot),
        burnAfterDownloads: options.burnAfterDownloads ?? null,
        membersEdit: options.membersEdit ?? false,
      },
      options.passToken,
    );
    return {
      code: created.code,
      ticket: created.ticket,
      role: "owner",
      kind: slot.kind,
      sessionKey: await importSessionKey(raw),
      linkSecret,
      expiresAt: created.expiresAt,
      limits: created.limits,
    };
  } finally {
    raw.fill(0);
  }
}

export async function accessKind(api: SessionApi, code: string): Promise<SlotKind> {
  return (await api.accessInfo(code)).kind;
}

export type EntrySecret =
  { open: true } | { password: string; argon2id: Argon2id } | { linkSecret: Bytes };

export async function enterSession(
  api: SessionApi,
  code: string,
  secret: EntrySecret,
  ticket?: string,
): Promise<SessionHandle> {
  let access: AccessKeys | null = null;
  if ("linkSecret" in secret) {
    access = await deriveLinkAccess(secret.linkSecret);
  } else if ("password" in secret) {
    const info = await api.accessInfo(code);
    if (info.kind === "link") throw new LinkRequiredError();
    if (info.kind === "password") {
      access = await derivePasswordAccess(
        secret.password,
        { ...info.kdf, salt: fromBase64Url(info.kdf.salt) },
        secret.argon2id,
      );
    }
  }

  const joined = await api.join(code, access?.accessToken ?? null, ticket);
  let kek: CryptoKey;
  if (joined.kind === "open") {
    if (joined.secret === undefined) throw new Error("an open session came without its secret");
    kek = await deriveOpenKek(fromBase64Url(joined.secret));
  } else if (access) {
    kek = access.kek;
  } else {
    throw new Error(`a ${joined.kind} session cannot be entered without its secret`);
  }
  const raw = await unwrapSessionKey(kek, fromBase64Url(joined.wrappedKey), joined.kind);
  try {
    let linkSecret: Bytes | null = null;
    if ("linkSecret" in secret) linkSecret = secret.linkSecret;
    return {
      code,
      ticket: joined.ticket,
      role: "member",
      kind: joined.kind,
      sessionKey: await importSessionKey(raw),
      linkSecret,
      expiresAt: joined.expiresAt,
    };
  } finally {
    raw.fill(0);
  }
}

export class LinkRequiredError extends Error {
  constructor() {
    super("this session is opened with its share link, not with a password");
    this.name = "LinkRequiredError";
  }
}

export type NewEntry = Exclude<SessionMode, { mode: "link" }>;

export interface ChangeEntryOptions {
  argon2id: Argon2id;
  cost?: Argon2idCost;
  currentPassword?: string;
}

export async function changeEntry(
  api: SlotApi,
  handle: SessionHandle,
  entry: NewEntry,
  options: ChangeEntryOptions,
): Promise<void> {
  const raw = await unwrapAgain(api, handle, options);
  try {
    let slot: PasswordSlot | OpenSlot;
    if (entry.mode === "password") {
      slot = await createPasswordSlot(entry.password, raw, options.argon2id, options.cost);
    } else {
      slot = await createOpenSlot(raw);
    }
    await api.replaceSlot(handle.code, handle.ticket, { slot: slotToWire(slot) });
  } finally {
    raw.fill(0);
  }
}

async function unwrapAgain(
  api: SlotApi,
  handle: SessionHandle,
  { argon2id, currentPassword }: ChangeEntryOptions,
): Promise<Bytes> {
  const slot = await api.slot(handle.code, handle.ticket);
  let kek: CryptoKey;
  if (slot.kind === "open") {
    kek = await deriveOpenKek(fromBase64Url(slot.secret));
  } else if (slot.kind === "link") {
    if (!handle.linkSecret) throw new Error("this device does not hold the link's secret");
    kek = (await deriveLinkAccess(handle.linkSecret)).kek;
  } else {
    if (!currentPassword) throw new CurrentPasswordError();
    const kdf = { ...slot.kdf, salt: fromBase64Url(slot.kdf.salt) };
    kek = (await derivePasswordAccess(currentPassword, kdf, argon2id)).kek;
  }
  let raw: Bytes;
  try {
    raw = await unwrapSessionKey(kek, fromBase64Url(slot.wrappedKey), slot.kind);
  } catch (error) {
    const wrongKey = error instanceof ProtocolError && error.code === "authentication_failed";
    if (wrongKey && slot.kind === "password") throw new CurrentPasswordError();
    throw error;
  }
  if (!(await isSameKey(await importSessionKey(raw), handle.sessionKey))) {
    throw new Error("the slot does not hold this session's key");
  }
  return raw;
}

async function isSameKey(first: SessionKey, second: SessionKey): Promise<boolean> {
  const sealed = await sealNote(await deriveNoteKey(first), "server", "update", new Uint8Array(1));
  return openNote(await deriveNoteKey(second), "server", "update", sealed).then(
    () => true,
    () => false,
  );
}

export class CurrentPasswordError extends Error {
  constructor() {
    super("the session's current password is needed, and this is not it");
    this.name = "CurrentPasswordError";
  }
}
