import type { BlobStore } from "../shared/provider/blob-store";
import { blobKeys, createBlobStore } from "../shared/provider/blob-store";
import type {
  AccessInfoResponse,
  DeclareFileRequest,
  FileEntry,
  KeySlotWire,
  LanEvent,
  NoteEvent,
  NoticeEvent,
  ReplaceSlotRequest,
  SessionView,
  SignalEvent,
  SlotResponse,
} from "@onesend/shared/contract";
import {
  ApiErrorCode,
  EVENTS_SUBPROTOCOL,
  LinkSlotWire,
  OpenSlotWire,
  PasswordSlotWire,
  StreamMessage,
} from "@onesend/shared/contract";
import type { Bytes, SlotKind } from "@onesend/shared/protocol";
import {
  accessVerifier,
  fromBase64Url,
  fromUtf8,
  PEER_ID_BYTES,
  randomBytes,
  sealedChunkLimit,
  toBase64Url,
  toHex,
  utf8,
} from "@onesend/shared/protocol";
import { DurableObject } from "cloudflare:workers";
import { z } from "zod";

import { errorMessage, log } from "../shared/log";
import { mintTicket, ticketHash } from "../shared/token";
import { ConfigRepository } from "../repository/config.repository";
import { PassRepository } from "../repository/pass.repository";
import {
  afterFailedAttempt,
  afterSuccessfulAttempt,
  checkDeclaration,
  checkNoteWrite,
  checkThumb,
  downloadsLeft,
  EMPTY_BUDGET,
  isAccessBlocked,
  isSealedSizeAcceptable,
  mayEdit,
  NOTE_LOG,
  OPEN_ACCESS,
  purgeBackoffMs,
  recordDropTime,
  reservedBytes,
  SESSION_CEILINGS,
  settleTime,
  takeNoteWrite,
  takeSignal,
  takeSlotChange,
  takeToggle,
  wantsSnapshot,
} from "./session.policy";
import type { Budget, NoteWrite } from "./session.policy";
import { unsentBytes } from "./pass.policy";
import { FreeUploads } from "../repository/session.repository";
import type {
  DeviceRow,
  FileRow,
  NoteRow,
  PurgeReason,
  SessionRecord,
} from "../repository/session.store";
import { SessionStore } from "../repository/session.store";
import { PurgeService } from "./purge.service";
import type { PurgeJob } from "./purge.types";
import { BLOBS_PER_JOB, FILES_PER_JOB } from "./purge.types";
import type { CreateInput, Outcome, SweepStatus, UploadClaims } from "./session.types";
import { refuse } from "./session.types";
import { database } from "../shared/database";
import { utcDay } from "../shared/util/time";

/** Deleted files whose blobs may wait to be handed to the purge queue (about 70 bytes each in the record). */
const MAX_PENDING_CLEANUP = 2000;

/** Event streams one device may hold: one per open page, and a few left by reconnects. */
const MAX_STREAMS_PER_DEVICE = 8;

/**
 * Event streams a session may hold in all. The local-network view lists every
 * other stream in it, and a list longer than 64 is refused by the clients.
 */
const MAX_STREAMS_PER_SESSION = 64;

/** Upload progress is pushed to connected devices at most this often. */
const PROGRESS_INTERVAL_MS = 500;

/** Once the burn-after count is reached, how long running downloads get to finish. */
const BURN_GRACE_MS = 60 * 60 * 1000;

const DENIED = refuse(ApiErrorCode.accessDenied);

/**
 * A key slot as the blob store keeps it. An open slot's secret is left out: it
 * is kept in the session record, so that neither store alone yields the key.
 */
const StoredSlot = z.discriminatedUnion("kind", [
  PasswordSlotWire,
  LinkSlotWire,
  OpenSlotWire.omit({ secret: true }),
]);
type StoredSlot = z.infer<typeof StoredSlot>;

/** A slot without what the session record keeps of it. */
function toStored(slot: KeySlotWire): StoredSlot {
  if (slot.kind === "open") return { kind: "open", wrappedKey: slot.wrappedKey };
  return slot;
}

/** What the session record says about its slot: the kind, and an open slot's secret. */
function recordOf(slot: KeySlotWire): Pick<SessionRecord, "kind" | "openSecret"> {
  if (slot.kind === "open") return { kind: "open", openSecret: slot.secret };
  return { kind: slot.kind };
}

/**
 * What the object remembers about one connection to the event stream, kept on
 * the socket so it survives hibernation. A connection gets a peer id when it
 * joins the local-network view and loses it when it leaves.
 */
interface Connection {
  deviceId: string;
  peerId: string | null;
  signals: Budget;
  /** Joins and leaves of the local-network view. Absent on streams opened before it existed. */
  toggles?: Budget;
}

/**
 * One session: its state, limits, devices and file ledger, addressed by the
 * session code. Everything about a session is decided here, one event at a
 * time, which is what makes "lock" and "destroy" take effect immediately.
 *
 * Methods follow one pattern: do everything that needs an `await` first, then
 * read the record, decide and write without awaiting in between. Other
 * requests can run during an `await`, never inside the final step.
 */
export class SessionObject extends DurableObject<Env> {
  private readonly store: SessionStore;
  private readonly blobs: BlobStore;
  /** The ledger of the space a key's sessions share. Used by sessions created with a key. */
  private readonly passes: PassRepository;
  /** The daily upload allowance of sessions created without a key. */
  private readonly freeUploads: FreeUploads;
  private readonly config: ConfigRepository;
  /** Hands what the session no longer needs to the purge queue. */
  private readonly purges: PurgeService;

  /**
   * The key slot, read from the blob store on first use. Memory only. Kept with
   * its blob's key, whose content never changes: another slot has another key.
   */
  private slot: { key: string; value: StoredSlot } | null = null;

  /** Sealed metadata by file id, read from the blob store on first use. Memory only. */
  private readonly metaCache = new Map<string, string>();

  /** Sealed note entries by blob id, kept from when they were written or first read. Memory only. */
  private readonly noteCache = new Map<string, Uint8Array>();

  /** Files whose thumbnail is being stored now, by id. */
  private readonly thumbsArriving = new Set<string>();

  /** What each device has spent of its note budget. Memory only: a coarse limit is enough. */
  private readonly noteBudgets = new Map<string, Budget>();

  /** What the owner has spent of the changes to how the session is entered. Memory only, too. */
  private slotBudget: Budget = EMPTY_BUDGET;

  private lastProgressAt = 0;
  private alarmFailures = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SessionStore(ctx.storage);
    this.blobs = createBlobStore(env);
    this.passes = new PassRepository(database(env));
    this.freeUploads = new FreeUploads(database(env));
    this.config = new ConfigRepository(database(env));
    this.purges = new PurgeService(env);
    // Keep-alive pings are answered without waking a hibernated object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    this.store.upgradeTables();
  }

  // ── Creating and entering ─────────────────────────────────────────────────

  async create(input: CreateInput): Promise<Outcome<{ ticket: string }>> {
    if (this.store.read()) return refuse(ApiErrorCode.unavailable);
    const ticket = await mintTicket(this.env.SIGNING_KEY, input.code);
    const hash = await ticketHash(ticket);
    const key = blobKeys.slot(input.uid);
    const stored = toStored(input.slot);
    // The slot is stored before the session exists: a session without its
    // slot could never be entered.
    await this.blobs.putBytes(key, utf8(JSON.stringify(stored)));

    if (this.store.read()) {
      await this.blobs.delete([key]);
      return refuse(ApiErrorCode.unavailable);
    }
    const now = Date.now();
    this.store.createTables();
    this.store.write({
      uid: input.uid,
      code: input.code,
      ...recordOf(input.slot),
      state: "active",
      createdAt: now,
      expiresAt: input.expiresAt,
      planId: input.planId,
      passId: input.passId,
      limits: input.limits,
      rules: input.rules,
      burnAfterDownloads: input.burnAfterDownloads,
      membersEdit: input.membersEdit,
      burnAt: null,
      access: OPEN_ACCESS,
      usage: { bytes: 0, files: 0, devices: 1, downloads: 0 },
      cleanup: [],
      purge: null,
    });
    this.store.addDevice(crypto.randomUUID(), hash, "owner", now);
    this.slot = { key, value: stored };
    await this.ctx.storage.setAlarm(input.expiresAt);
    return { ok: true, ticket };
  }

  /** What a visitor needs to derive an access token. Null when there is no session. */
  async accessInfo(): Promise<AccessInfoResponse | null> {
    const record = await this.live();
    if (!record) return null;
    const slot = await this.loadSlot(record);
    if (!slot) return null;
    if (slot.kind === "password") return { kind: "password", kdf: slot.kdf };
    if (slot.kind === "open") return { kind: "open" };
    return { kind: "link" };
  }

  /**
   * Lets a device in: anyone into an open session, whose code the caller has
   * already named; otherwise a device whose access token matches the slot's
   * verifier. Every failure a stranger can cause gives the same answer.
   *
   * A device that has been in comes back as the device it was, with the ticket
   * it still holds (`heldTicket`), also when a new password put it out: its
   * files are still its own, and its unfinished uploads go on.
   */
  async join(
    accessToken: string | null,
    heldTicket: string | null = null,
  ): Promise<
    Outcome<{
      kind: SlotKind;
      wrappedKey: string;
      /** Open sessions only: what unwraps `wrappedKey`. */
      secret: string | null;
      ticket: string;
      expiresAt: number;
    }>
  > {
    const before = await this.live();
    if (!before) return DENIED;
    const slot = await this.loadSlot(before);
    if (!slot) return DENIED;
    const matches =
      slot.kind === "open" || (accessToken !== null && (await this.matchesSlot(slot, accessToken)));
    const minted = await mintTicket(this.env.SIGNING_KEY, before.code);
    const fresh = { ticket: minted, hash: await ticketHash(minted) };
    let held: typeof fresh | null = null;
    if (heldTicket !== null) held = { ticket: heldTicket, hash: await ticketHash(heldTicket) };

    const now = Date.now();
    const record = this.current(before.uid, now);
    // The owner may have replaced the slot meanwhile: the one checked above opens nothing now.
    if (!record || record.slotId !== before.slotId) return DENIED;
    // While entry is paused, even the right secret is refused, so the pause
    // itself cannot be told apart from a wrong guess.
    if (isAccessBlocked(record.access, now)) return DENIED;
    if (!matches) {
      record.access = afterFailedAttempt(record.access, record.rules, now);
      this.store.write(record);
      this.broadcast("changed");
      return DENIED;
    }
    if (record.state === "locked") return refuse(ApiErrorCode.sessionLocked);
    let device = fresh;
    if (held && this.store.isMember(held.hash)) device = held;
    const isNew = device === fresh;
    // Any number of devices may enter; the ceiling only keeps the object's tables bounded.
    if (isNew && record.usage.devices >= SESSION_CEILINGS.devices) {
      return refuse(ApiErrorCode.limitDevices);
    }
    let secret: string | null = null;
    if (slot.kind === "open") secret = record.openSecret ?? null;
    // An open session whose secret is gone could not be read by the new device.
    if (slot.kind === "open" && secret === null) return refuse(ApiErrorCode.unavailable);

    record.access = afterSuccessfulAttempt(record.access);
    if (isNew) {
      record.usage.devices += 1;
      this.store.addDevice(crypto.randomUUID(), device.hash, "member", now);
    } else {
      this.store.letBackIn(device.hash);
    }
    this.store.write(record);
    this.broadcast("changed");
    return {
      ok: true,
      kind: slot.kind,
      wrappedKey: slot.wrappedKey,
      secret,
      ticket: device.ticket,
      expiresAt: record.expiresAt,
    };
  }

  /** Whether a token would open this session. Counts nothing; used to mark abuse reports verified. */
  async verifyAccess(accessToken: string): Promise<boolean> {
    const record = await this.live();
    if (!record) return false;
    const slot = await this.loadSlot(record);
    if (!slot) return false;
    return this.matchesSlot(slot, accessToken);
  }

  // ── Inside the session ────────────────────────────────────────────────────

  async view(ticket: string): Promise<Outcome<{ view: SessionView }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const { record, device } = entered;
    const files = this.store.listFiles();
    await this.loadMetas(record.uid, files);

    const entries: FileEntry[] = [];
    for (const file of files) {
      const meta = this.metaCache.get(file.id);
      if (!meta) continue;
      entries.push({
        id: file.id,
        chunkSize: file.chunk_size,
        chunks: file.chunks,
        committed: file.committed,
        storedBytes: file.stored_bytes,
        state: file.state,
        meta,
        mine: file.device_id === device.id,
        createdAt: file.created_at,
        thumb: file.thumb_bytes > 0,
      });
    }
    let state: SessionView["state"] = "active";
    if (record.state === "locked") state = "locked";
    let attempts: SessionView["attempts"] = null;
    if (device.role === "owner") {
      attempts = {
        failed: record.access.failedSinceReview,
        blocked: isAccessBlocked(record.access, Date.now()),
      };
    }
    return {
      ok: true,
      view: {
        code: record.code,
        state,
        role: device.role,
        kind: record.kind,
        planId: record.planId ?? "free",
        createdAt: record.createdAt,
        expiresAt: record.expiresAt,
        limits: record.limits,
        usage: record.usage,
        burnAfterDownloads: record.burnAfterDownloads,
        membersEdit: record.membersEdit ?? true,
        attempts,
        files: entries,
        noteLast: this.store.noteStats().last,
      },
    };
  }

  /** Owner: disable the session. Members are refused until it is unlocked. Nothing is deleted. */
  async lock(ticket: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (entered.device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    entered.record.state = "locked";
    this.store.write(entered.record);
    this.removeMembersFromLan();
    this.broadcast("locked");
    return { ok: true };
  }

  /** Owner: enable the session again and reopen entry after wrong attempts. */
  async unlock(ticket: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (entered.device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    entered.record.state = "active";
    entered.record.access = OPEN_ACCESS;
    this.store.write(entered.record);
    this.broadcast("unlocked");
    return { ok: true };
  }

  /**
   * Owner: let the other devices add and delete files and edit the Text, or
   * stop letting them. It holds from the next request on; a file whose upload
   * has begun may still arrive.
   */
  async setMembersEdit(ticket: string, membersEdit: boolean): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (entered.device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    entered.record.membersEdit = membersEdit;
    this.store.write(entered.record);
    this.broadcast("changed");
    return { ok: true };
  }

  /** Owner: the key slot, to unwrap the session key from before `replaceSlot`. */
  async readSlot(ticket: string): Promise<Outcome<{ slot: SlotResponse }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const { record, device } = entered;
    if (device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    const slot = await this.loadSlot(record);
    if (!slot) return refuse(ApiErrorCode.unavailable);
    const { wrappedKey } = slot;
    if (slot.kind === "password") {
      return { ok: true, slot: { kind: "password", kdf: slot.kdf, wrappedKey } };
    }
    if (slot.kind === "link") return { ok: true, slot: { kind: "link", wrappedKey } };
    const secret = record.openSecret;
    if (secret === undefined) return refuse(ApiErrorCode.unavailable);
    return { ok: true, slot: { kind: "open", secret, wrappedKey } };
  }

  /**
   * Owner: from now on the session is entered another way, with this password
   * or with the code alone. The record decides which slot counts, so the change
   * is one write; the slot it replaces is then deleted, after which the old
   * password, link or secret unwraps nothing.
   *
   * A password also puts every other device out: each must enter it to go on.
   */
  async replaceSlot(ticket: string, slot: ReplaceSlotRequest["slot"]): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (entered.device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    const budget = takeSlotChange(this.slotBudget, Date.now());
    this.slotBudget = budget.state;
    if (!budget.allowed) return refuse(ApiErrorCode.rateLimited);
    const { uid } = entered.record;
    const slotId = toHex(randomBytes(16));
    const key = blobKeys.slot(uid, slotId);
    const stored = toStored(slot);
    await this.blobs.putBytes(key, utf8(JSON.stringify(stored)));

    const record = this.current(uid, Date.now());
    if (!record) {
      await this.blobs.delete([key]);
      return refuse(ApiErrorCode.ticketInvalid);
    }
    delete record.openSecret;
    // Wrong attempts at the way in that no longer exists count for nothing.
    this.store.write({ ...record, ...recordOf(slot), slotId, access: OPEN_ACCESS });
    this.slot = { key, value: stored };
    // With no password left to enter, nothing keeps out a device that knows the code.
    if (slot.kind === "password") this.store.putOutMembers();
    else this.store.letAllBackIn();
    this.broadcast("changed");
    this.dropOutsideStreams();
    log.info("session.slot_replaced", { uid, from: record.kind, to: slot.kind });
    try {
      await this.blobs.delete([blobKeys.slot(uid, record.slotId)]);
    } catch (error) {
      // It goes with the session at the latest.
      log.error("session.slot_delete_failed", { uid, error: errorMessage(error) });
    }
    return { ok: true };
  }

  /** Owner: end the session now and delete everything it stored. */
  async destroy(ticket: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (entered.device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    await this.beginPurge(entered.record, "owner");
    return { ok: true };
  }

  // ── Files ─────────────────────────────────────────────────────────────────

  /**
   * Adds a file to the session. `network` is the keyed hash of the network the
   * request came from: a session without a key counts its files against the
   * free daily allowance of all such sessions and of that network.
   */
  async declareFile(
    ticket: string,
    request: DeclareFileRequest,
    network: string,
  ): Promise<Outcome<{ claims: UploadClaims }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (!mayEdit(entered.record, entered.device)) return refuse(ApiErrorCode.ownerOnly);
    const { uid } = entered.record;
    let early: ApiErrorCode | null;
    if (this.store.getFile(request.fileId) !== null) early = ApiErrorCode.badRequest;
    else early = checkDeclaration(request, entered.record.limits, entered.record.usage);
    if (early) return refuse(early);

    let sealedMeta: Bytes;
    try {
      sealedMeta = fromBase64Url(request.meta);
    } catch {
      return refuse(ApiErrorCode.badRequest);
    }

    const reserved = reservedBytes(request.size, request.chunks);
    const passId = entered.record.passId ?? null;

    // Without a key, the file counts against today's free allowance before
    // anything is stored for it. One statement decides, so files declared at
    // once in different sessions cannot both take the last of it.
    const day = utcDay(Date.now());
    if (!passId) {
      const settings = await this.config.settings();
      const full = await this.freeUploads.take(day, network, reserved, {
        total: settings.maxFreeUploadBytesPerDay,
        network: settings.maxFreeUploadBytesPerNetworkPerDay,
      });
      if (full === "network") return refuse(ApiErrorCode.limitFreeNetwork);
      if (full === "total") return refuse(ApiErrorCode.limitFreeDaily);
    }
    /** For a file refused after it was counted: it stores nothing, so it costs nothing. */
    const giveBackFree = async () => {
      if (passId) return;
      try {
        await this.freeUploads.giveBack(day, network, reserved);
      } catch (error) {
        // The day's count stays a little high, which only errs on the safe side.
        log.error("session.free_give_back_failed", { uid, error: errorMessage(error) });
      }
    };

    try {
      await this.blobs.putBytes(blobKeys.meta(uid, request.fileId), sealedMeta);
    } catch (error) {
      await giveBackFree();
      throw error;
    }

    // A session created with a key shares the key's space with the key's other
    // sessions: a file counts against it when it is declared. The key's count
    // decides in one statement, so two files declared at once, here or in
    // another session of the key, cannot both take the last of it.
    if (passId && !(await this.passes.useBytes(passId, reserved))) {
      return refuse(ApiErrorCode.limitPassBytes);
    }

    // Other requests may have run while the metadata was being stored.
    const now = Date.now();
    const record = this.current(uid, now);
    const duplicate = this.store.getFile(request.fileId) !== null;
    let late = this.lateRefusal(record, entered.device);
    if (!late && duplicate) late = ApiErrorCode.badRequest;
    if (!late && record) late = checkDeclaration(request, record.limits, record.usage);
    if (late || !record) {
      // Each declaration counted its own bytes, a duplicate included.
      if (passId) await this.giveBackToPass(uid, passId, reserved);
      await giveBackFree();
      return refuse(late ?? ApiErrorCode.ticketInvalid);
    }

    this.store.insertFile({
      id: request.fileId,
      device_id: entered.device.id,
      size: request.size,
      chunk_size: request.chunkSize,
      chunks: request.chunks,
      reserved_bytes: reserved,
      created_at: now,
    });
    record.usage.files += 1;
    record.usage.bytes += reserved;
    this.store.write(record);
    this.metaCache.set(request.fileId, request.meta);
    this.broadcast("changed");
    return { ok: true, claims: this.claimsFor(record, request.fileId, request) };
  }

  /** A fresh grant for a file this device is still uploading. */
  async uploadClaims(ticket: string, fileId: string): Promise<Outcome<{ claims: UploadClaims }>> {
    const found = await this.ownFile(ticket, fileId);
    if (!found.ok) return found;
    return {
      ok: true,
      claims: this.claimsFor(found.record, fileId, {
        chunks: found.file.chunks,
        chunkSize: found.file.chunk_size,
      }),
    };
  }

  /** Which chunks of a file are stored, so an interrupted upload can resume. */
  async uploadStatus(
    ticket: string,
    fileId: string,
  ): Promise<Outcome<{ chunks: number; committed: string }>> {
    const found = await this.ownFile(ticket, fileId);
    if (!found.ok) return found;
    return {
      ok: true,
      chunks: found.file.chunks,
      committed: toBase64Url(this.store.committedBitmap(found.file)),
    };
  }

  /**
   * Records a chunk the Worker has just stored under a valid grant.
   *
   * - "kept": recorded.
   * - "refused": it must not be kept (the session ended or is locked, the file
   *   is gone, its device was put out, the size is wrong); the Worker deletes
   *   the blob.
   * - "refused-committed": refused, but this index was committed by an earlier
   *   upload. The blob under its key is that chunk (sent again, most likely,
   *   after a lost answer), so the Worker leaves it in place.
   */
  // eslint-disable-next-line @typescript-eslint/require-await -- an RPC method, awaited by its caller
  async commitChunk(
    uid: string,
    fileId: string,
    index: number,
    size: number,
  ): Promise<"kept" | "refused" | "refused-committed"> {
    const file = this.store.getFile(fileId);
    let refused: "refused" | "refused-committed" = "refused";
    if (file && this.store.hasChunk(fileId, index)) refused = "refused-committed";
    const record = this.current(uid, Date.now());
    if (!record || record.state !== "active" || !file) return refused;
    if (!this.store.findDeviceById(file.device_id)) return refused;
    const shape = { size: file.size, chunkSize: file.chunk_size, chunks: file.chunks };
    if (!isSealedSizeAcceptable(shape, index, size)) return refused;

    const updated = this.store.recordChunk(file, index, size);
    if (updated.state === "complete") this.broadcast("changed");
    else this.broadcastProgress();
    return "kept";
  }

  /**
   * Stores a file's sealed thumbnail, which the Worker received under the
   * file's upload grant. A file takes one, and keeps it.
   */
  async storeThumb(uid: string, fileId: string, sealed: Uint8Array): Promise<Outcome> {
    const early = this.thumbRefusal(uid, fileId, sealed.length);
    if (early) return refuse(early);
    // Two at once: the first one wins.
    if (this.thumbsArriving.has(fileId)) return refuse(ApiErrorCode.badRequest);
    this.thumbsArriving.add(fileId);
    try {
      const key = blobKeys.thumb(uid, fileId);
      await this.blobs.putBytes(key, sealed);
      // Other requests may have run while it was being stored.
      const late = this.thumbRefusal(uid, fileId, sealed.length);
      if (late) {
        await this.blobs.delete([key]);
        return refuse(late);
      }
      this.store.setThumb(fileId, sealed.length);
    } finally {
      this.thumbsArriving.delete(fileId);
    }
    this.broadcast("changed");
    return { ok: true };
  }

  /** Why a file may not be given a thumbnail now. Null when it may. */
  private thumbRefusal(uid: string, fileId: string, size: number): ApiErrorCode | null {
    const record = this.current(uid, Date.now());
    const file = this.store.getFile(fileId);
    // As for a chunk: the session ended or is locked, the file is gone, or its device was put out.
    if (record?.state !== "active" || !file) return ApiErrorCode.chunkRejected;
    if (!this.store.findDeviceById(file.device_id)) return ApiErrorCode.chunkRejected;
    if (file.thumb_bytes > 0) return ApiErrorCode.badRequest;
    return checkThumb(size, this.store.thumbBytes());
  }

  /**
   * Names the blob of a file's thumbnail, for any device that may list the
   * files. Looking at it is not a download, and counts toward nothing.
   */
  async thumbKey(ticket: string, fileId: string): Promise<Outcome<{ key: string }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const file = this.store.getFile(fileId);
    if (!file || file.thumb_bytes === 0) return refuse(ApiErrorCode.notFound);
    return { ok: true, key: blobKeys.thumb(entered.record.uid, fileId) };
  }

  /** Removes a file. Its blobs are emptied by the alarm, in the background. */
  async deleteFile(ticket: string, fileId: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const file = this.store.getFile(fileId);
    if (!file) return refuse(ApiErrorCode.notFound);
    return this.removeFiles(entered.record, entered.device, [file]);
  }

  /**
   * Removes several files at once. Files already gone are skipped; the others
   * go together, or none does if the device may not delete one of them.
   */
  async deleteFiles(ticket: string, fileIds: readonly string[]): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const files = [...new Set(fileIds)].flatMap((id) => this.store.getFile(id) ?? []);
    return this.removeFiles(entered.record, entered.device, files);
  }

  /** Deletes files the device may delete: its own, or any for the owner. */
  private async removeFiles(
    record: SessionRecord,
    device: DeviceRow,
    files: readonly FileRow[],
  ): Promise<Outcome> {
    const mayDelete = (file: FileRow) => file.device_id === device.id || device.role === "owner";
    if (!mayEdit(record, device) || !files.every(mayDelete)) {
      return refuse(ApiErrorCode.ownerOnly);
    }
    if (files.length === 0) return { ok: true };
    // Deleted files wait in the session's one record until the alarm empties
    // them. A device that deletes faster than that waits, so the record stays
    // far below the platform's size limit for one stored value.
    if (record.cleanup.length + files.length > MAX_PENDING_CLEANUP) {
      return refuse(ApiErrorCode.rateLimited);
    }
    for (const file of files) {
      this.store.deleteFile(file.id);
      record.usage.files -= 1;
      record.usage.bytes -= file.reserved_bytes;
      record.cleanup.push(blobKeys.file(record.uid, file.id));
      this.metaCache.delete(file.id);
    }
    this.store.write(record);
    this.broadcast("changed");
    // A deleted file still counts against the key, except what of it never arrived.
    if (record.passId) {
      const unsent = files.reduce((sum, file) => sum + unsentBytes(file), 0);
      await this.giveBackToPass(record.uid, record.passId, unsent);
    }
    await this.ctx.storage.setAlarm(Date.now());
    return { ok: true };
  }

  // ── Downloads ─────────────────────────────────────────────────────────────

  /** Registers that this device downloads a file. Counted once per device and file. */
  async startDownload(ticket: string, fileId: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const { record, device } = entered;
    const file = this.store.getFile(fileId);
    if (!file) return refuse(ApiErrorCode.notFound);
    // A device does not use up a download for its own upload, nor for a repeat.
    if (file.device_id === device.id || this.store.hasDownload(device.id, fileId)) {
      return { ok: true };
    }
    if (downloadsLeft(record.burnAfterDownloads, record.usage.downloads) === 0) {
      return refuse(ApiErrorCode.limitDownloads);
    }
    const now = Date.now();
    this.store.addDownload(device.id, fileId, now);
    record.usage.downloads += 1;
    const burning =
      record.burnAfterDownloads !== null && record.usage.downloads >= record.burnAfterDownloads;
    if (burning && record.burnAt === null) record.burnAt = now + BURN_GRACE_MS;
    this.store.write(record);
    this.broadcast("changed");
    if (burning) await this.schedule(record);
    return { ok: true };
  }

  /**
   * Whether a connection in the local-network view belongs to the device that
   * uploaded a file. A device asks before it takes that file's copy from a
   * nearby device: every member can seal bytes under the file's id, but only
   * the uploader's copy is the file.
   */
  async isUploaderPeer(
    ticket: string,
    fileId: string,
    peerId: string,
  ): Promise<Outcome<{ uploader: boolean }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const file = this.store.getFile(fileId);
    if (!file) return refuse(ApiErrorCode.notFound);
    const uploader = this.ctx.getWebSockets().some((socket) => {
      const connection = socket.deserializeAttachment() as Connection | null;
      return connection?.peerId === peerId && connection.deviceId === file.device_id;
    });
    return { ok: true, uploader };
  }

  /** The device finished a download. Ends a burn-after session once all downloads are done. */
  async completeDownload(ticket: string, fileId: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const { record, device } = entered;
    this.store.completeDownload(device.id, fileId, Date.now());
    if (record.burnAt !== null && this.store.openDownloads() === 0) {
      await this.beginPurge(record, "burned");
    }
    return { ok: true };
  }

  /**
   * Decides whether a device may read a chunk and names the blob. Asked for
   * every chunk, so locking or destroying a session stops downloads at once.
   */
  async chunkKey(ticket: string, fileId: string, index: number): Promise<Outcome<{ key: string }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const { record, device } = entered;
    const file = this.store.getFile(fileId);
    if (!file) return refuse(ApiErrorCode.notFound);
    if (file.device_id !== device.id && !this.store.hasDownload(device.id, fileId)) {
      return refuse(ApiErrorCode.notFound);
    }
    if (!Number.isInteger(index) || index < 0 || !this.store.hasChunk(fileId, index)) {
      return refuse(ApiErrorCode.notFound);
    }
    return { ok: true, key: blobKeys.chunk(record.uid, fileId, index) };
  }

  // ── The shared note ───────────────────────────────────────────────────────

  /**
   * The note as stored, for a device that opens it or catches up: at most one
   * snapshot and the edits after it. `last` is read together with the list,
   * so every entry the device does not get here reaches it as an event.
   */
  async readNote(
    ticket: string,
  ): Promise<Outcome<{ last: number; entries: { seq: number; data: Uint8Array }[] }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const { uid } = entered.record;
    const rows = this.store.noteEntries();
    const { last } = this.store.noteStats();
    // A snapshot may retire some of these rows meanwhile; their blobs stay
    // readable for a while after that, so the reads below still find them.
    const read = await Promise.all(
      rows.map(async (row) => {
        const data =
          this.noteCache.get(row.blob_id) ??
          (await this.blobs.getBytes(blobKeys.noteEntry(uid, row.blob_id)));
        return { row, data };
      }),
    );
    // Keep what is still in the log for the next device; a retired entry is about to go.
    const kept = new Set(this.store.noteEntries().map((row) => row.blob_id));
    const entries: { seq: number; data: Uint8Array }[] = [];
    for (const { row, data } of read) {
      if (!data) {
        log.error("session.note_entry_missing", { uid, seq: row.seq });
        return refuse(ApiErrorCode.unavailable);
      }
      if (kept.has(row.blob_id)) this.noteCache.set(row.blob_id, data);
      entries.push({ seq: row.seq, data });
    }
    return { ok: true, last, entries };
  }

  /**
   * Adds one sealed entry to the note: an edit, or a snapshot that replaces
   * every entry up to `covers`. Any device of the session may write, members
   * only while the session is not locked. The entry goes to the blob store
   * first and is then announced to every device that may read the note.
   */
  async writeNote(
    ticket: string,
    write: Omit<NoteWrite, "size">,
    data: Uint8Array,
  ): Promise<Outcome<{ seq: number; compact: boolean }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const { device } = entered;
    if (!mayEdit(entered.record, device)) return refuse(ApiErrorCode.ownerOnly);
    const { uid } = entered.record;
    const request: NoteWrite = { ...write, size: data.length };

    const budget = takeNoteWrite(this.noteBudgets.get(device.id) ?? EMPTY_BUDGET, Date.now());
    this.noteBudgets.set(device.id, budget.state);
    if (!budget.allowed) return refuse(ApiErrorCode.rateLimited);
    const early = checkNoteWrite(request, this.store.noteStats());
    if (early) return refuse(early);

    const blobId = toHex(randomBytes(16));
    const key = blobKeys.noteEntry(uid, blobId);
    await this.blobs.putBytes(key, data);

    // Other requests may have run while the entry was being stored.
    const now = Date.now();
    const record = this.current(uid, now);
    const stats = this.store.noteStats();
    const late = this.lateRefusal(record, device) ?? checkNoteWrite(request, stats);
    if (late || !record) {
      await this.blobs.delete([key]);
      return refuse(late ?? ApiErrorCode.ticketInvalid);
    }

    let covers = 0;
    if (request.kind === "snapshot") covers = request.covers;
    const row: NoteRow = {
      seq: stats.last + 1,
      blob_id: blobId,
      kind: request.kind,
      covers,
      size: data.length,
      device_id: device.id,
      created_at: now,
    };
    this.noteCache.set(blobId, data);
    if (row.kind === "snapshot") {
      for (const retired of this.store.addNoteSnapshot(row, now + NOTE_LOG.retireMs)) {
        this.noteCache.delete(retired);
      }
    } else {
      this.store.insertNoteEntry(row);
    }
    let eventData: NoteEvent["data"] = null;
    if (row.kind === "update") eventData = toBase64Url(data);
    this.broadcastNote(record, {
      type: "note",
      seq: row.seq,
      data: eventData,
    });
    const compact = row.kind === "update" && wantsSnapshot(this.store.noteStats());
    if (row.kind === "snapshot") await this.schedule(record);
    return { ok: true, seq: row.seq, compact };
  }

  // ── Sweeps and alarms ─────────────────────────────────────────────────────

  /**
   * Called by the purge queue's consumer for a session id: for the session's
   * own deletion, or for the expiry sweep when the directory believes the
   * session is overdue. This object alone decides whether the session has
   * ended; one past its expiry ends here. From then on its deletion belongs
   * to the caller, which ends it with `finishPurge`.
   */
  async sweep(uid: string): Promise<SweepStatus> {
    const record = this.store.read();
    if (!record || record.uid !== uid) return { status: "unknown" };
    if (record.state !== "destroyed") {
      if (Date.now() < record.expiresAt) return { status: "live", expiresAt: record.expiresAt };
      await this.beginPurge(record, "expired");
    }
    const ended = this.store.read();
    if (!ended?.purge || ended.uid !== uid) return { status: "unknown" };
    const { purge } = ended;
    // The caller holds the deletion now; this object only waits for its end.
    if (!purge.queued) {
      // A record an older version began to purge may still hold its secret and content.
      delete ended.openSecret;
      purge.queued = true;
      this.store.write(ended);
      this.store.clearContent();
    }
    await this.ctx.storage.setAlarm(recordDropTime(purge.settleAt));
    return {
      status: "purging",
      settleAt: purge.settleAt,
      reason: purge.reason,
      startedAt: purge.startedAt,
    };
  }

  /**
   * Called by the purge queue's consumer once nothing the session stored is
   * left and its directory row is gone: this object wipes what it still
   * keeps. Safe to call twice.
   */
  async finishPurge(uid: string): Promise<void> {
    const record = this.store.read();
    if (!record || record.uid !== uid || record.state !== "destroyed") return;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  override async alarm(): Promise<void> {
    const record = this.store.read();
    if (!record) return;
    try {
      if (record.state === "destroyed") {
        await this.handOverPurge(record);
        return;
      }
      const now = Date.now();
      if (now >= record.expiresAt) {
        await this.beginPurge(record, "expired");
      } else if (record.burnAt !== null && now >= record.burnAt) {
        await this.beginPurge(record, "burned");
      } else {
        await this.handOverCleanup(record);
      }
      this.alarmFailures = 0;
    } catch (error) {
      // Never let the alarm throw: retry on our own schedule instead, so the
      // platform's retry budget is never used up.
      const failures = this.noteAlarmFailure();
      log.error("session.alarm_failed", {
        uid: record.uid,
        failures,
        error: errorMessage(error),
      });
      await this.ctx.storage.setAlarm(Date.now() + purgeBackoffMs(failures));
    }
  }

  // ── Live events ───────────────────────────────────────────────────────────

  /** Accepts the session's WebSocket. The ticket travels as the second subprotocol. */
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response(null, { status: 426 });
    }
    const [protocol, ticket] = (request.headers.get("sec-websocket-protocol") ?? "")
      .split(",")
      .map((part) => part.trim());
    if (protocol !== EVENTS_SUBPROTOCOL || !ticket) return new Response(null, { status: 400 });
    const entered = await this.enter(ticket);
    if (!entered.ok) return new Response(null, { status: 401 });

    // A device has a stream per open page; past a few, its oldest makes room
    // (a page that reconnected may leave one behind). A session has a bounded
    // number in all, so the local-network view never lists more than it can.
    const own = this.ctx.getWebSockets(entered.device.id);
    for (const stale of own.slice(0, Math.max(0, own.length - MAX_STREAMS_PER_DEVICE + 1))) {
      this.dropStream(stale, "too many streams for one device");
    }
    if (this.ctx.getWebSockets().length >= MAX_STREAMS_PER_SESSION) {
      return new Response(null, { status: 429 });
    }

    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [entered.device.id]);
    pair[1].serializeAttachment({
      deviceId: entered.device.id,
      peerId: null,
      signals: EMPTY_BUDGET,
    } satisfies Connection);
    this.sendLan(pair[1]);
    return new Response(null, {
      status: 101,
      webSocket: pair[0],
      headers: { "sec-websocket-protocol": EVENTS_SUBPROTOCOL },
    });
  }

  /**
   * The only thing a device sends on the stream (besides the auto-answered
   * ping): joining or leaving the local-network view, and signalling messages
   * for another connection in it. The object passes those on unread; they are
   * sealed with a key the server does not have. Anything else is ignored.
   */
  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string" || message.length > 32 * 1024) return;
    let parsed: StreamMessage;
    try {
      const result = StreamMessage.safeParse(JSON.parse(message));
      if (!result.success) return;
      parsed = result.data;
    } catch {
      return;
    }
    const connection = ws.deserializeAttachment() as Connection | null;
    if (!connection) return;

    // The device must still be allowed in: not put out, not a member of a locked session.
    const record = await this.live();
    let device: DeviceRow | null = null;
    if (record) device = this.store.findDeviceById(connection.deviceId);
    if (!record || !device || (record.state === "locked" && device.role !== "owner")) {
      if (connection.peerId) this.leaveLan(ws, connection);
      return;
    }

    if (parsed.type === "lan") {
      // Joining or leaving is told to every connection, so it has a budget of
      // its own: a connection that toggles without end is ignored.
      const budget = takeToggle(connection.toggles ?? EMPTY_BUDGET, Date.now());
      connection.toggles = budget.state;
      ws.serializeAttachment(connection);
      if (!budget.allowed) return;
      if (parsed.on && !connection.peerId) {
        connection.peerId = toHex(randomBytes(PEER_ID_BYTES));
        ws.serializeAttachment(connection);
        this.broadcastLan();
      } else if (!parsed.on && connection.peerId) {
        this.leaveLan(ws, connection);
      } else {
        // Nothing changed; the sender still learns where things stand.
        this.sendLan(ws);
      }
      return;
    }

    // A signalling message: from a connection in the view, to another one in it, within budget.
    if (!connection.peerId || parsed.to === connection.peerId) return;
    const budget = takeSignal(connection.signals, Date.now());
    connection.signals = budget.state;
    ws.serializeAttachment(connection);
    if (!budget.allowed) return;
    const target = this.lanConnections().find(({ peerId }) => peerId === parsed.to);
    if (!target) return;
    const event: SignalEvent = { type: "signal", from: connection.peerId, data: parsed.data };
    try {
      target.socket.send(JSON.stringify(event));
    } catch {
      // The target is closing; its peer will notice the connection never opens.
    }
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    const connection = ws.deserializeAttachment() as Connection | null;
    if (connection?.peerId) this.leaveLan(ws, connection);
    try {
      if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) {
        ws.close(code, reason);
      } else {
        ws.close();
      }
    } catch {
      // Already closed.
    }
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  /** The record of a running session. Ends the session first when its time is up. */
  private async live(): Promise<SessionRecord | null> {
    const record = this.store.read();
    if (!record || record.state === "destroyed") return null;
    if (Date.now() >= record.expiresAt) {
      await this.beginPurge(record, "expired");
      return null;
    }
    return record;
  }

  /** Re-reads the record after an `await` and checks it is still the same running session. */
  private current(uid: string, now: number): SessionRecord | null {
    const record = this.store.read();
    if (!record || record.uid !== uid || record.state === "destroyed") return null;
    if (now < record.expiresAt) return record;
    return null;
  }

  /**
   * Resolves a ticket to its device. Members are refused while the session is
   * locked, and one that a new password put out is told to enter again.
   */
  private async enter(
    ticket: string,
  ): Promise<Outcome<{ record: SessionRecord; device: DeviceRow }>> {
    const hash = await ticketHash(ticket);
    const record = await this.live();
    if (!record) return refuse(ApiErrorCode.ticketInvalid);
    const device = this.store.findDevice(hash);
    if (!device && this.store.isOutside(hash)) return refuse(ApiErrorCode.enterAgain);
    if (!device) return refuse(ApiErrorCode.ticketInvalid);
    if (record.state === "locked" && device.role !== "owner") {
      return refuse(ApiErrorCode.sessionLocked);
    }
    return { ok: true, record, device };
  }

  /**
   * Why a device that had entered to change something may not do so any more,
   * once what it waited for is done. Null when it still may.
   */
  private lateRefusal(record: SessionRecord | null, device: DeviceRow): ApiErrorCode | null {
    if (!record) return ApiErrorCode.ticketInvalid;
    if (!this.store.findDeviceById(device.id)) return ApiErrorCode.enterAgain;
    if (record.state === "locked" && device.role !== "owner") return ApiErrorCode.sessionLocked;
    if (!mayEdit(record, device)) return ApiErrorCode.ownerOnly;
    return null;
  }

  /** A file the calling device declared (or any file, for the owner). */
  private async ownFile(
    ticket: string,
    fileId: string,
  ): Promise<Outcome<{ record: SessionRecord; file: FileRow }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const file = this.store.getFile(fileId);
    if (!file) return refuse(ApiErrorCode.notFound);
    if (file.device_id !== entered.device.id && entered.device.role !== "owner") {
      return refuse(ApiErrorCode.notFound);
    }
    return { ok: true, record: entered.record, file };
  }

  private claimsFor(
    record: SessionRecord,
    fileId: string,
    file: { chunks: number; chunkSize: number },
  ): UploadClaims {
    return {
      code: record.code,
      uid: record.uid,
      fileId,
      chunks: file.chunks,
      maxBytes: sealedChunkLimit(file.chunkSize),
      grantTtlSeconds: record.rules.grantTtlSeconds,
    };
  }

  private async loadSlot(record: SessionRecord): Promise<StoredSlot | null> {
    const key = blobKeys.slot(record.uid, record.slotId);
    if (this.slot?.key === key) return this.slot.value;
    const bytes = await this.blobs.getBytes(key);
    if (!bytes) return null;
    const parsed = StoredSlot.safeParse(JSON.parse(fromUtf8(bytes)));
    if (!parsed.success) return null;
    this.slot = { key, value: parsed.data };
    return parsed.data;
  }

  /** Whether a token proves the slot's secret. An open slot has no secret to prove. */
  private async matchesSlot(slot: StoredSlot, accessToken: string): Promise<boolean> {
    if (slot.kind === "open") return false;
    try {
      const presented = await accessVerifier(fromBase64Url(accessToken));
      const expected = fromBase64Url(slot.verifier);
      return (
        presented.length === expected.length && crypto.subtle.timingSafeEqual(presented, expected)
      );
    } catch {
      return false;
    }
  }

  private async loadMetas(uid: string, files: readonly FileRow[]): Promise<void> {
    const missing = files.filter((file) => !this.metaCache.has(file.id));
    await Promise.all(
      missing.map(async (file) => {
        const bytes = await this.blobs.getBytes(blobKeys.meta(uid, file.id));
        if (bytes) this.metaCache.set(file.id, toBase64Url(bytes));
      }),
    );
  }

  /**
   * Sends a note entry to every connection whose device may read the note:
   * all of them, or only the owner's while the session is locked.
   */
  private broadcastNote(record: SessionRecord, event: NoteEvent): void {
    const message = JSON.stringify(event);
    const roles = new Map<string, DeviceRow["role"] | null>();
    for (const socket of this.ctx.getWebSockets()) {
      const deviceId = (socket.deserializeAttachment() as Connection | null)?.deviceId;
      if (!deviceId) continue;
      if (record.state === "locked") {
        if (!roles.has(deviceId))
          roles.set(deviceId, this.store.findDeviceById(deviceId)?.role ?? null);
        if (roles.get(deviceId) !== "owner") continue;
      }
      try {
        socket.send(message);
      } catch {
        // Closing; the device catches up when it reconnects.
      }
    }
  }

  /** The connections in the local-network view, with their sockets. */
  private lanConnections(): { socket: WebSocket; peerId: string }[] {
    const found: { socket: WebSocket; peerId: string }[] = [];
    for (const socket of this.ctx.getWebSockets()) {
      const connection = socket.deserializeAttachment() as Connection | null;
      if (connection?.peerId) found.push({ socket, peerId: connection.peerId });
    }
    return found;
  }

  private leaveLan(ws: WebSocket, connection: Connection): void {
    connection.peerId = null;
    try {
      ws.serializeAttachment(connection);
    } catch {
      // The socket is gone; so is its attachment.
    }
    this.broadcastLan();
  }

  /** Closes one stream, taking it out of the local-network view first. */
  private dropStream(socket: WebSocket, reason: string): void {
    const connection = socket.deserializeAttachment() as Connection | null;
    if (connection?.peerId) this.leaveLan(socket, connection);
    try {
      socket.close(1008, reason);
    } catch {
      // Already closed.
    }
  }

  /** Closes the streams of devices that were put out. */
  private dropOutsideStreams(): void {
    for (const socket of this.ctx.getWebSockets()) {
      const connection = socket.deserializeAttachment() as Connection | null;
      if (!connection || this.store.findDeviceById(connection.deviceId)) continue;
      this.dropStream(socket, "the session has a new password");
    }
  }

  /**
   * A lock takes every member out of the local-network view at once, not when
   * it next sends something: from then on no signal reaches it, and the others
   * are told it left, so they close their direct connections to it.
   */
  private removeMembersFromLan(): void {
    let changed = false;
    for (const socket of this.ctx.getWebSockets()) {
      const connection = socket.deserializeAttachment() as Connection | null;
      if (!connection?.peerId) continue;
      if (this.store.findDeviceById(connection.deviceId)?.role === "owner") continue;
      connection.peerId = null;
      try {
        socket.serializeAttachment(connection);
      } catch {
        // The socket is gone; so is its attachment.
      }
      changed = true;
    }
    if (changed) this.broadcastLan();
  }

  /**
   * Tells every connection who is in the local-network view: those in it, to
   * connect to each other; the others, to show that someone is waiting there.
   */
  private broadcastLan(): void {
    for (const socket of this.ctx.getWebSockets()) this.sendLan(socket);
  }

  private sendLan(socket: WebSocket): void {
    const own = (socket.deserializeAttachment() as Connection | null)?.peerId ?? null;
    const event: LanEvent = {
      type: "lan",
      self: own,
      peers: this.lanConnections()
        .map(({ peerId }) => peerId)
        .filter((peerId) => peerId !== own),
    };
    try {
      socket.send(JSON.stringify(event));
    } catch {
      // Closing; it will be told again when it reconnects.
    }
  }

  private broadcast(type: NoticeEvent["type"]): void {
    const message = JSON.stringify({ type } satisfies NoticeEvent);
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.send(message);
      } catch {
        // The socket is closing; its device will refetch when it reconnects.
      }
    }
  }

  private broadcastProgress(): void {
    const now = Date.now();
    if (now - this.lastProgressAt < PROGRESS_INTERVAL_MS) return;
    this.lastProgressAt = now;
    this.broadcast("changed");
  }

  /**
   * Arms the alarm for whatever comes first: pending cleanup, a replaced note
   * entry that may be deleted, the burn deadline, expiry.
   */
  private async schedule(record: SessionRecord): Promise<void> {
    let next: number;
    if (record.cleanup.length > 0) {
      next = Date.now();
    } else {
      next = Math.min(
        record.expiresAt,
        record.burnAt ?? Number.POSITIVE_INFINITY,
        this.store.nextNoteGarbageAt() ?? Number.POSITIVE_INFINITY,
      );
    }
    await this.ctx.storage.setAlarm(next);
  }

  /**
   * Hands what a running session no longer needs to the purge queue: the
   * blobs of deleted files, and entries of the Text a snapshot replaced once
   * their grace time is over. They leave this object's lists once sent.
   */
  private async handOverCleanup(start: SessionRecord): Promise<void> {
    let record = start;
    if (record.cleanup.length > 0) {
      const { uid } = record;
      const prefixes = [...record.cleanup];
      const jobs: PurgeJob[] = [];
      for (let from = 0; from < prefixes.length; from += FILES_PER_JOB) {
        jobs.push({ kind: "files", uid, prefixes: prefixes.slice(from, from + FILES_PER_JOB) });
      }
      await this.purges.enqueue(jobs, Date.now());
      const fresh = this.current(uid, Date.now());
      if (!fresh) {
        // The session ended meanwhile: the alarm ends it, and its purge removes everything.
        await this.ctx.storage.setAlarm(Date.now());
        return;
      }
      const sent = new Set(prefixes);
      fresh.cleanup = fresh.cleanup.filter((prefix) => !sent.has(prefix));
      this.store.write(fresh);
      record = fresh;
    }

    const due = this.store.dueNoteGarbage(Date.now(), BLOBS_PER_JOB);
    if (due.length > 0) {
      const { uid } = record;
      await this.purges.enqueue(
        [{ kind: "blobs", uid, keys: due.map((blobId) => blobKeys.noteEntry(uid, blobId)) }],
        Date.now(),
      );
      const fresh = this.current(uid, Date.now());
      if (!fresh) {
        await this.ctx.storage.setAlarm(Date.now());
        return;
      }
      this.store.removeNoteGarbage(due);
      record = fresh;
    }
    await this.schedule(record);
  }

  /**
   * Ends the session. From this call on every request is refused, and what
   * this object knew of its devices, files and Text goes at once; the alarm
   * then hands the deletion of what the session stored to the purge queue
   * (see `handOverPurge`).
   */
  private async beginPurge(record: SessionRecord, reason: PurgeReason): Promise<void> {
    const now = Date.now();
    record.state = "destroyed";
    record.purge = {
      reason,
      startedAt: now,
      settleAt: settleTime(now, record.rules),
      keysGone: false,
      deleted: 0,
      failures: 0,
      queued: false,
    };
    // The purge deletes the session's whole prefix, which holds every file
    // still waiting here, and a short record is one that can always be written.
    record.cleanup = [];
    // Without its wrapped key the secret unlocks nothing; it goes all the same.
    delete record.openSecret;
    // Files still on their way when the session ends give the key back what never arrived.
    let unsent = 0;
    if (record.passId) {
      unsent = this.store.listFiles().reduce((sum, file) => sum + unsentBytes(file), 0);
    }
    this.store.write(record);
    this.store.clearContent();
    this.slot = null;
    this.metaCache.clear();
    this.noteCache.clear();

    this.broadcast("destroyed");
    for (const socket of this.ctx.getWebSockets()) {
      try {
        socket.close(1000, "session destroyed");
      } catch {
        // Already closed.
      }
    }
    log.info("session.destroyed", { uid: record.uid, reason });
    if (record.passId) await this.giveBackToPass(record.uid, record.passId, unsent);
    await this.ctx.storage.setAlarm(now);
  }

  /**
   * Gives bytes back to the session's key. A failure is only logged: the key's
   * count stays a little high, which only errs on the side of the space.
   */
  private async giveBackToPass(uid: string, passId: string, bytes: number): Promise<void> {
    if (bytes <= 0) return;
    try {
      await this.passes.giveBackBytes(passId, bytes);
    } catch (error) {
      log.error("session.pass_give_back_failed", { uid, bytes, error: errorMessage(error) });
    }
  }

  /**
   * The alarm of an ended session: sends its deletion to the purge queue.
   * The queue's consumer deletes what the session stored and then calls
   * `finishPurge`. Should that never come, the record goes a day after the
   * settle time all the same; whatever is left under an id no object knows,
   * the consumer and the sweeps remove.
   */
  private async handOverPurge(record: SessionRecord): Promise<void> {
    if (!record.purge) return;
    const { uid } = record;
    if (!record.purge.queued) {
      // A record an older version began to purge may still hold its secret and content.
      if (record.openSecret !== undefined) {
        delete record.openSecret;
        this.store.write(record);
      }
      this.store.clearContent();
      await this.purges.enqueue([{ kind: "session", uid, code: record.code }], Date.now());
      const fresh = this.store.read();
      if (!fresh?.purge || fresh.uid !== uid) return;
      fresh.purge.queued = true;
      fresh.purge.failures = 0;
      this.store.write(fresh);
      await this.ctx.storage.setAlarm(recordDropTime(fresh.purge.settleAt));
      return;
    }
    const dropAt = recordDropTime(record.purge.settleAt);
    if (Date.now() < dropAt) {
      await this.ctx.storage.setAlarm(dropAt);
      return;
    }
    log.error("session.purge_unconfirmed", { uid });
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  private noteAlarmFailure(): number {
    const record = this.store.read();
    if (record?.purge) {
      record.purge.failures += 1;
      this.store.write(record);
      return record.purge.failures;
    }
    this.alarmFailures += 1;
    return this.alarmFailures;
  }
}
