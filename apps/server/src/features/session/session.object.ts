import { DurableObject } from "cloudflare:workers";
import { z } from "zod";

import { database } from "../../modules/database";
import type { BlobStore } from "../../modules/storage";
import { blobKeys, createBlobStore } from "../../modules/storage";
import type {
  AccessInfoResponse,
  DeclareFileRequest,
  FileEntry,
  KeySlotWire,
  NoteEvent,
  ReplaceSlotRequest,
  SessionView,
  SlotResponse,
} from "../../shared/contract";
import {
  ApiErrorCode,
  EVENTS_SUBPROTOCOL,
  LinkSlotWire,
  OpenSlotWire,
  PasswordSlotWire,
} from "../../shared/contract";
import { errorMessage, log } from "../../shared/log";
import type { Bytes, SlotKind } from "../../shared/protocol";
import {
  accessVerifier,
  fromBase64Url,
  fromUtf8,
  randomBytes,
  sealedChunkLimit,
  toBase64Url,
  toHex,
  utf8,
} from "../../shared/protocol";
import { ConfigRepository } from "../../shared/repository/config.repository";
import { mintTicket, ticketHash } from "../../shared/token";
import { readStreamMessage } from "../../shared/util/socket";
import { utcDay } from "../../shared/util/time";
import { PassRepository } from "../pass/pass.repository";
import { unsentBytes } from "../pass/pass.service";
import type { PurgeJob } from "../retention/purge.service";
import { BLOBS_PER_JOB, FILES_PER_JOB, PurgeService } from "../retention/purge.service";
import { FreeUploads } from "./session.repository";
import type { Budget, NoteWrite } from "./session.rules";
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
  sealedChunkBound,
  SESSION_CEILINGS,
  settleTime,
  takeNoteWrite,
  takeSlotChange,
  wantsSnapshot,
} from "./session.rules";
import type { DeviceRow, FileRow, NoteRow, PurgeReason, SessionRecord } from "./session.store";
import { SessionStore } from "./session.store";
import { SessionStreams } from "./session.streams";
import type { CreateInput, Outcome, SweepStatus, UploadClaims } from "./session.types";
import { refuse } from "./session.types";

const MAX_PENDING_CLEANUP = 2000;

const BURN_GRACE_MS = 60 * 60 * 1000;

const DENIED = refuse(ApiErrorCode.accessDenied);

const StoredSlot = z.discriminatedUnion("kind", [
  PasswordSlotWire,
  LinkSlotWire,
  OpenSlotWire.omit({ secret: true }),
]);
type StoredSlot = z.infer<typeof StoredSlot>;

function shapeOf(file: FileRow): { size: number; chunkSize: number; chunks: number } {
  return { size: file.size, chunkSize: file.chunk_size, chunks: file.chunks };
}

function toStored(slot: KeySlotWire): StoredSlot {
  if (slot.kind === "open") return { kind: "open", wrappedKey: slot.wrappedKey };
  return slot;
}

function recordOf(slot: KeySlotWire): Pick<SessionRecord, "kind" | "openSecret"> {
  if (slot.kind === "open") return { kind: "open", openSecret: slot.secret };
  return { kind: slot.kind };
}

export class SessionObject extends DurableObject<Env> {
  private readonly store: SessionStore;
  private readonly streams: SessionStreams;
  private readonly blobs: BlobStore;
  private readonly passes: PassRepository;
  private readonly freeUploads: FreeUploads;
  private readonly config: ConfigRepository;
  private readonly purges: PurgeService;

  private slot: { key: string; value: StoredSlot } | null = null;

  private readonly metaCache = new Map<string, string>();

  private readonly noteCache = new Map<string, Uint8Array>();

  private readonly thumbsArriving = new Set<string>();

  private readonly noteBudgets = new Map<string, Budget>();

  private slotBudget: Budget = EMPTY_BUDGET;

  private alarmFailures = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SessionStore(ctx.storage);
    this.streams = new SessionStreams(ctx, this.store);
    this.blobs = createBlobStore(env);
    this.passes = new PassRepository(database(env));
    this.freeUploads = new FreeUploads(database(env));
    this.config = new ConfigRepository(database(env));
    this.purges = new PurgeService(env);
    this.store.upgradeTables();
  }

  async create(input: CreateInput): Promise<Outcome<{ ticket: string }>> {
    if (this.store.read()) return refuse(ApiErrorCode.unavailable);
    const ticket = await mintTicket(this.env.SIGNING_KEY, input.code);
    const hash = await ticketHash(ticket);
    const key = blobKeys.slot(input.uid);
    const stored = toStored(input.slot);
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

  async accessInfo(): Promise<AccessInfoResponse | null> {
    const record = await this.live();
    if (!record) return null;
    const slot = await this.loadSlot(record);
    if (!slot) return null;
    if (slot.kind === "password") return { kind: "password", kdf: slot.kdf };
    if (slot.kind === "open") return { kind: "open" };
    return { kind: "link" };
  }

  async join(
    accessToken: string | null,
    heldTicket: string | null = null,
  ): Promise<
    Outcome<{
      kind: SlotKind;
      wrappedKey: string;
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
    if (!record || record.slotId !== before.slotId) return DENIED;
    if (isAccessBlocked(record.access, now)) return DENIED;
    if (!matches) {
      record.access = afterFailedAttempt(record.access, record.rules, now);
      if (record.access.hardBlocked) log.warn("session.entry_closed", { uid: record.uid });
      this.store.write(record);
      this.streams.broadcast("changed");
      return DENIED;
    }
    if (record.state === "locked") return refuse(ApiErrorCode.sessionLocked);
    let device = fresh;
    if (held && this.store.isMember(held.hash)) device = held;
    const isNew = device === fresh;
    if (isNew && record.usage.devices >= SESSION_CEILINGS.devices) {
      return refuse(ApiErrorCode.limitDevices);
    }
    let secret: string | null = null;
    if (slot.kind === "open") secret = record.openSecret ?? null;
    if (slot.kind === "open" && secret === null) return refuse(ApiErrorCode.unavailable);

    record.access = afterSuccessfulAttempt(record.access);
    if (isNew) {
      record.usage.devices += 1;
      this.store.addDevice(crypto.randomUUID(), device.hash, "member", now);
    } else {
      this.store.letBackIn(device.hash);
    }
    this.store.write(record);
    this.streams.broadcast("changed");
    return {
      ok: true,
      kind: slot.kind,
      wrappedKey: slot.wrappedKey,
      secret,
      ticket: device.ticket,
      expiresAt: record.expiresAt,
    };
  }

  async verifyAccess(accessToken: string): Promise<boolean> {
    const record = await this.live();
    if (!record) return false;
    const slot = await this.loadSlot(record);
    if (!slot) return false;
    return this.matchesSlot(slot, accessToken);
  }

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

  async lock(ticket: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (entered.device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    entered.record.state = "locked";
    this.store.write(entered.record);
    this.streams.removeMembersFromLan();
    this.streams.broadcast("locked");
    return { ok: true };
  }

  async unlock(ticket: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (entered.device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    entered.record.state = "active";
    entered.record.access = OPEN_ACCESS;
    this.store.write(entered.record);
    this.streams.broadcast("unlocked");
    return { ok: true };
  }

  async setMembersEdit(ticket: string, membersEdit: boolean): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (entered.device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    entered.record.membersEdit = membersEdit;
    this.store.write(entered.record);
    this.streams.broadcast("changed");
    return { ok: true };
  }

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
    this.store.write({ ...record, ...recordOf(slot), slotId, access: OPEN_ACCESS });
    this.slot = { key, value: stored };
    if (slot.kind === "password") this.store.putOutMembers();
    else this.store.letAllBackIn();
    this.streams.broadcast("changed");
    this.streams.dropOutside();
    log.info("session.slot_replaced", { uid, from: record.kind, to: slot.kind });
    try {
      await this.blobs.delete([blobKeys.slot(uid, record.slotId)]);
    } catch (error) {
      log.error("session.slot_delete_failed", { uid, error: errorMessage(error) });
    }
    return { ok: true };
  }

  async destroy(ticket: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    if (entered.device.role !== "owner") return refuse(ApiErrorCode.ownerOnly);
    await this.beginPurge(entered.record, "owner");
    return { ok: true };
  }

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

    const day = utcDay(Date.now());
    if (passId) {
      const fits = await this.passes.useBytes(passId, reserved);
      if (!fits) return refuse(ApiErrorCode.limitPassBytes);
    } else {
      const settings = await this.config.settings();
      const full = await this.freeUploads.take(day, network, reserved, {
        total: settings.maxFreeUploadBytesPerDay,
        network: settings.maxFreeUploadBytesPerNetworkPerDay,
      });
      if (full === "network") return refuse(ApiErrorCode.limitFreeNetwork);
      if (full === "total") return refuse(ApiErrorCode.limitFreeDaily);
    }
    const giveBack = async () => {
      if (passId) return this.giveBackToPass(uid, passId, reserved);
      try {
        await this.freeUploads.giveBack(day, network, reserved);
      } catch (error) {
        log.error("session.free_give_back_failed", { uid, error: errorMessage(error) });
      }
    };

    try {
      await this.blobs.putBytes(blobKeys.meta(uid, request.fileId), sealedMeta);
    } catch (error) {
      await giveBack();
      throw error;
    }

    const now = Date.now();
    const record = this.current(uid, now);
    const duplicate = this.store.getFile(request.fileId) !== null;
    let late = this.lateRefusal(record, entered.device);
    if (!late && duplicate) late = ApiErrorCode.badRequest;
    if (!late && record) late = checkDeclaration(request, record.limits, record.usage);
    if (late || !record) {
      await giveBack();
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
    this.streams.broadcast("changed");
    return { ok: true, claims: this.claimsFor(record, request.fileId, request) };
  }

  async uploadClaims(ticket: string, fileId: string): Promise<Outcome<{ claims: UploadClaims }>> {
    const found = await this.ownFile(ticket, fileId);
    if (!found.ok) return found;
    return {
      ok: true,
      claims: this.claimsFor(found.record, fileId, shapeOf(found.file)),
    };
  }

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

  // eslint-disable-next-line @typescript-eslint/require-await
  async commitChunk(
    uid: string,
    fileId: string,
    index: number,
    size: number,
  ): Promise<"kept" | "refused" | "refused-committed"> {
    const record = this.current(uid, Date.now());
    const file = this.store.getFile(fileId);
    if (!record || !file) return "refused";
    const accepted =
      record.state === "active" &&
      this.store.findDeviceById(file.device_id) !== null &&
      isSealedSizeAcceptable(shapeOf(file), index, size);
    if (!accepted && !this.store.hasChunk(fileId, index)) return "refused";

    const updated = this.store.recordChunk(file, index, size);
    if (!accepted) return "refused-committed";
    if (updated.state === "complete") this.streams.broadcast("changed");
    else this.streams.broadcastProgress();
    return "kept";
  }

  async storeThumb(uid: string, fileId: string, sealed: Uint8Array): Promise<Outcome> {
    const early = this.thumbRefusal(uid, fileId, sealed.length);
    if (early) return refuse(early);
    if (this.thumbsArriving.has(fileId)) return refuse(ApiErrorCode.badRequest);
    this.thumbsArriving.add(fileId);
    try {
      const key = blobKeys.thumb(uid, fileId);
      await this.blobs.putBytes(key, sealed);
      const late = this.thumbRefusal(uid, fileId, sealed.length);
      if (late) {
        await this.blobs.delete([key]);
        return refuse(late);
      }
      this.store.setThumb(fileId, sealed.length);
    } finally {
      this.thumbsArriving.delete(fileId);
    }
    this.streams.broadcast("changed");
    return { ok: true };
  }

  private thumbRefusal(uid: string, fileId: string, size: number): ApiErrorCode | null {
    const record = this.current(uid, Date.now());
    const file = this.store.getFile(fileId);
    if (record?.state !== "active" || !file) return ApiErrorCode.chunkRejected;
    if (!this.store.findDeviceById(file.device_id)) return ApiErrorCode.chunkRejected;
    if (file.thumb_bytes > 0) return ApiErrorCode.badRequest;
    return checkThumb(size, this.store.thumbBytes());
  }

  async thumbKey(ticket: string, fileId: string): Promise<Outcome<{ key: string }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const file = this.store.getFile(fileId);
    if (!file || file.thumb_bytes === 0) return refuse(ApiErrorCode.notFound);
    return { ok: true, key: blobKeys.thumb(entered.record.uid, fileId) };
  }

  async deleteFile(ticket: string, fileId: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const file = this.store.getFile(fileId);
    if (!file) return refuse(ApiErrorCode.notFound);
    return this.removeFiles(entered.record, entered.device, [file]);
  }

  async deleteFiles(ticket: string, fileIds: readonly string[]): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const files = [...new Set(fileIds)].flatMap((id) => this.store.getFile(id) ?? []);
    return this.removeFiles(entered.record, entered.device, files);
  }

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
    this.streams.broadcast("changed");
    if (record.passId) {
      const unsent = files.reduce((sum, file) => sum + unsentBytes(file), 0);
      await this.giveBackToPass(record.uid, record.passId, unsent);
    }
    await this.ctx.storage.setAlarm(Date.now());
    return { ok: true };
  }

  async startDownload(ticket: string, fileId: string): Promise<Outcome> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const { record, device } = entered;
    const file = this.store.getFile(fileId);
    if (!file) return refuse(ApiErrorCode.notFound);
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
    this.streams.broadcast("changed");
    if (burning) await this.schedule(record);
    return { ok: true };
  }

  async isUploaderPeer(
    ticket: string,
    fileId: string,
    peerId: string,
  ): Promise<Outcome<{ uploader: boolean }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const file = this.store.getFile(fileId);
    if (!file) return refuse(ApiErrorCode.notFound);
    return { ok: true, uploader: this.streams.isPeerOf(file.device_id, peerId) };
  }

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

  async readNote(
    ticket: string,
  ): Promise<Outcome<{ last: number; entries: { seq: number; data: Uint8Array }[] }>> {
    const entered = await this.enter(ticket);
    if (!entered.ok) return entered;
    const { uid } = entered.record;
    const rows = this.store.noteEntries();
    const { last } = this.store.noteStats();
    const read = await Promise.all(
      rows.map(async (row) => {
        const data =
          this.noteCache.get(row.blob_id) ??
          (await this.blobs.getBytes(blobKeys.noteEntry(uid, row.blob_id)));
        return { row, data };
      }),
    );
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
    this.streams.broadcastNote(record, {
      type: "note",
      seq: row.seq,
      data: eventData,
    });
    const compact = row.kind === "update" && wantsSnapshot(this.store.noteStats());
    if (row.kind === "snapshot") await this.schedule(record);
    return { ok: true, seq: row.seq, compact };
  }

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
    if (!purge.queued) {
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
      const failures = this.noteAlarmFailure();
      log.error("session.alarm_failed", {
        uid: record.uid,
        failures,
        error: errorMessage(error),
      });
      await this.ctx.storage.setAlarm(Date.now() + purgeBackoffMs(failures));
    }
  }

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
    return this.streams.open(entered.device.id);
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const parsed = readStreamMessage(message);
    if (parsed) this.streams.receive(ws, parsed, await this.live());
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    this.streams.closed(ws, code, reason);
  }

  private async live(): Promise<SessionRecord | null> {
    const record = this.store.read();
    if (!record || record.state === "destroyed") return null;
    if (Date.now() >= record.expiresAt) {
      await this.beginPurge(record, "expired");
      return null;
    }
    return record;
  }

  private current(uid: string, now: number): SessionRecord | null {
    const record = this.store.read();
    if (!record || record.uid !== uid || record.state === "destroyed") return null;
    if (now < record.expiresAt) return record;
    return null;
  }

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

  private lateRefusal(record: SessionRecord | null, device: DeviceRow): ApiErrorCode | null {
    if (!record) return ApiErrorCode.ticketInvalid;
    if (!this.store.findDeviceById(device.id)) return ApiErrorCode.enterAgain;
    if (record.state === "locked" && device.role !== "owner") return ApiErrorCode.sessionLocked;
    if (!mayEdit(record, device)) return ApiErrorCode.ownerOnly;
    return null;
  }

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
    file: { size: number; chunkSize: number; chunks: number },
  ): UploadClaims {
    return {
      code: record.code,
      uid: record.uid,
      fileId,
      chunks: file.chunks,
      maxBytes: sealedChunkLimit(file.chunkSize),
      lastBytes: sealedChunkBound(file, file.chunks - 1),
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
    record.cleanup = [];
    delete record.openSecret;
    let unsent = 0;
    if (record.passId) {
      unsent = this.store.listFiles().reduce((sum, file) => sum + unsentBytes(file), 0);
    }
    this.store.write(record);
    this.store.clearContent();
    this.slot = null;
    this.metaCache.clear();
    this.noteCache.clear();

    this.streams.end();
    log.info("session.destroyed", { uid: record.uid, reason });
    if (record.passId) await this.giveBackToPass(record.uid, record.passId, unsent);
    await this.ctx.storage.setAlarm(now);
  }

  private async giveBackToPass(uid: string, passId: string, bytes: number): Promise<void> {
    if (bytes <= 0) return;
    try {
      await this.passes.giveBackBytes(passId, bytes);
    } catch (error) {
      log.error("session.pass_give_back_failed", { uid, bytes, error: errorMessage(error) });
    }
  }

  private async handOverPurge(record: SessionRecord): Promise<void> {
    if (!record.purge) return;
    const { uid } = record;
    if (!record.purge.queued) {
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
