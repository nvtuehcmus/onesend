import type { Limits } from "@onesend/shared/contract";
import { slotToWire } from "@onesend/shared/contract";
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
} from "@onesend/shared/protocol";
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
} from "@onesend/shared/protocol";

import type { ApiClient } from "./api";

export type SessionApi = Pick<ApiClient, "createSession" | "accessInfo" | "join">;

/** What changing the way into a session takes of the API. */
export type SlotApi = Pick<ApiClient, "slot" | "replaceSlot">;

/** Everything a device holds about a session it is in. */
export interface SessionHandle {
  code: string;
  /** This device's credential. */
  ticket: string;
  role: "owner" | "member";
  kind: SlotKind;
  sessionKey: SessionKey;
  /** For an end-to-end (link) session: the secret that goes after `#` in the share link. */
  linkSecret: Bytes | null;
  expiresAt: number;
}

/**
 * How others enter a session, and so who can read it: Quick, Password and End
 * to end. Quick is the default; the other two are chosen under Options.
 *
 * - `open`: the code alone. The server keeps what it takes to read the session.
 * - `password`: the code and the password. Only devices that know the
 *   password can read the session.
 * - `link`: the share link alone. Its secret goes after `#` and never reaches
 *   the server; only devices that have the link can read the session.
 */
export type SessionMode =
  { mode: "open" } | { mode: "password"; password: string } | { mode: "link" };

export type CreateOptions = SessionMode & {
  argon2id: Argon2id;
  cost?: Argon2idCost;
  burnAfterDownloads?: number | null;
  /** Whether the devices that enter may add files and edit the Text. Default: they only download. */
  membersEdit?: boolean;
  /** The device token of a plan key: the session gets the key's plan. */
  passToken?: string | null;
};

/**
 * Creates a session. The session key is generated here and leaves this device
 * only wrapped: under the password or the link secret, which the server never
 * sees, or, for a quick session, under a secret the server keeps to let the
 * code in.
 */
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

/** How the session behind a code is entered, as far as the server will say. */
export async function accessKind(api: SessionApi, code: string): Promise<SlotKind> {
  return (await api.accessInfo(code)).kind;
}

/**
 * What a device enters with: nothing but the code (`open`), a password, or
 * the secret of an end-to-end share link.
 */
export type EntrySecret =
  { open: true } | { password: string; argon2id: Argon2id } | { linkSecret: Bytes };

/**
 * Enters a session. Fails with the API's `access_denied` when the secret is
 * wrong, and equally when the code names no session: the two cannot be told
 * apart. A password typed for a session that has none is not needed and is
 * not sent: the code alone opens such a session.
 *
 * A device that has been in the session passes the `ticket` it holds, and
 * comes back as the device it was: with that ticket, and its files its own.
 */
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

/** The session is end to end: it is entered through its share link or QR code, never by its code alone. */
export class LinkRequiredError extends Error {
  constructor() {
    super("this session is opened with its share link, not with a password");
    this.name = "LinkRequiredError";
  }
}

/**
 * How a session that runs may be entered from now on. Never through a link: end
 * to end says the server could not open the session at any time.
 */
export type NewEntry = Exclude<SessionMode, { mode: "link" }>;

export interface ChangeEntryOptions {
  argon2id: Argon2id;
  cost?: Argon2idCost;
  /** The session's password, where it has one. */
  currentPassword?: string;
}

/**
 * Owner: changes how the session is entered. Its key stays what it is, so what
 * was sent before stays readable: the key is taken out of the slot it is in and
 * wrapped for the new way in. Where it is under a password, that takes the
 * password, which nothing keeps; a wrong one is found out on this device.
 */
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

/** The bytes of the session's key, out of the slot it is in now. Wipe them after use. */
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
  // The server chose the slot. Wrapped again, a key of its own would let it
  // read what the devices that enter later send.
  if (!(await isSameKey(await importSessionKey(raw), handle.sessionKey))) {
    throw new Error("the slot does not hold this session's key");
  }
  return raw;
}

/** Whether two session keys are the same one: what the first seals, the second opens. */
async function isSameKey(first: SessionKey, second: SessionKey): Promise<boolean> {
  const sealed = await sealNote(await deriveNoteKey(first), "server", "update", new Uint8Array(1));
  return openNote(await deriveNoteKey(second), "server", "update", sealed).then(
    () => true,
    () => false,
  );
}

/** Changing the way into the session takes its password, and what was given is not it. */
export class CurrentPasswordError extends Error {
  constructor() {
    super("the session's current password is needed, and this is not it");
    this.name = "CurrentPasswordError";
  }
}
