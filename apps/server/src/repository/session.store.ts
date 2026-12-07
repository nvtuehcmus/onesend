import type { Limits } from "@onesend/shared/contract";

import type { AccessState, NoteStats, SessionRules } from "../service/session.policy";

/**
 * Storage of one session object.
 *
 * Nothing here is secret-bearing, by design: Cloudflare keeps a 30-day restore
 * history of a Durable Object's storage, and its documentation does not say
 * that wiping the object clears it. Key slots, sealed metadata and the sealed
 * entries of the shared note therefore live in the blob store, where a delete
 * is final. What stays here is state, counters, limits, hashes of random
 * device tickets, and the names and sizes of those blobs.
 *
 * One exception: the secret of an open slot (a session without a password,
 * which the server opens for anyone with the code). It is kept here, apart
 * from the wrapped key in the blob store, so that neither store alone yields
 * the session key. Once the session's blobs are deleted the secret unlocks
 * nothing, and the purge drops it from the record as well.
 */

export type PurgeReason = "expired" | "owner" | "burned";

export interface PurgeProgress {
  reason: PurgeReason;
  startedAt: number;
  /** Earliest time the final check may run. */
  settleAt: number;
  /** The key slot and sealed metadata are gone. Kept for older versions, which delete in the object. */
  keysGone: boolean;
  /** Blobs deleted so far by an older version. */
  deleted: number;
  /** Failed purge steps in a row. */
  failures: number;
  /**
   * The deletion is in the purge queue's hands. Absent in records an older
   * version wrote: read as not yet.
   */
  queued?: boolean;
}

export interface SessionRecord {
  /** Random id that names the session's prefix in the blob store. */
  uid: string;
  code: string;
  kind: "password" | "link" | "open";
  /** Names the key slot's blob once the owner replaced the slot. Absent: the one the session began with. */
  slotId?: string;
  /** Open sessions only: the secret handed to every device that enters (base64url). */
  openSecret?: string;
  state: "active" | "locked" | "destroyed";
  createdAt: number;
  expiresAt: number;
  /** Absent in records written before plans were sold; read as the free plan. */
  planId?: string;
  /** The key the session was created with, if any. */
  passId?: string | null;
  limits: Limits;
  rules: SessionRules;
  burnAfterDownloads: number | null;
  /**
   * Whether devices other than the owner may add and delete files and edit
   * the Text. Absent in records written before the choice existed, when every
   * device could: read as true.
   */
  membersEdit?: boolean;
  /** Set when the burn-after count is reached: destroy at this time at the latest. */
  burnAt: number | null;
  access: AccessState;
  usage: { bytes: number; files: number; devices: number; downloads: number };
  /** Blob prefixes of deleted files that still have to be emptied. */
  cleanup: string[];
  purge: PurgeProgress | null;
}

export type DeviceRow = {
  id: string;
  role: "owner" | "member";
  created_at: number;
};

export type FileRow = {
  id: string;
  device_id: string;
  /** Declared plaintext size. */
  size: number;
  chunk_size: number;
  chunks: number;
  reserved_bytes: number;
  stored_bytes: number;
  committed: number;
  state: "uploading" | "complete";
  created_at: number;
  /** Sealed bytes of the file's thumbnail. 0 while it has none. */
  thumb_bytes: number;
};

/** One stored entry of the shared note. Its sealed bytes are a blob named by `blob_id`. */
export type NoteRow = {
  /** Order in which the object accepted the entry, from 1. */
  seq: number;
  blob_id: string;
  /** "update": one edit. "snapshot": merges every entry up to `covers`. */
  kind: "update" | "snapshot";
  covers: number;
  /** Sealed bytes. */
  size: number;
  device_id: string;
  created_at: number;
};

const RECORD_KEY = "session";

/** The shared note's tables. Kept apart so `upgradeTables` can add them to older objects. */
const NOTE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS note_entries (
    seq        INTEGER PRIMARY KEY,
    blob_id    TEXT NOT NULL,
    kind       TEXT NOT NULL,
    covers     INTEGER NOT NULL DEFAULT 0,
    size       INTEGER NOT NULL,
    device_id  TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS note_garbage (
    blob_id      TEXT PRIMARY KEY,
    delete_after INTEGER NOT NULL,
    size         INTEGER NOT NULL DEFAULT 0
  ) WITHOUT ROWID;
`;

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS devices (
    id          TEXT PRIMARY KEY,
    ticket_hash TEXT NOT NULL UNIQUE,
    role        TEXT NOT NULL,
    created_at  INTEGER NOT NULL,
    outside     INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS files (
    id             TEXT PRIMARY KEY,
    device_id      TEXT NOT NULL,
    size           INTEGER NOT NULL,
    chunk_size     INTEGER NOT NULL,
    chunks         INTEGER NOT NULL,
    reserved_bytes INTEGER NOT NULL,
    stored_bytes   INTEGER NOT NULL DEFAULT 0,
    committed      INTEGER NOT NULL DEFAULT 0,
    state          TEXT NOT NULL DEFAULT 'uploading',
    created_at     INTEGER NOT NULL,
    thumb_bytes    INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS chunks (
    file_id TEXT NOT NULL,
    idx     INTEGER NOT NULL,
    size    INTEGER NOT NULL,
    PRIMARY KEY (file_id, idx)
  ) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS downloads (
    device_id    TEXT NOT NULL,
    file_id      TEXT NOT NULL,
    started_at   INTEGER NOT NULL,
    completed_at INTEGER,
    PRIMARY KEY (device_id, file_id)
  ) WITHOUT ROWID;
  ${NOTE_SCHEMA}
`;

const FILE_COLUMNS = `id, device_id, size, chunk_size, chunks, reserved_bytes,
                      stored_bytes, committed, state, created_at, thumb_bytes`;

const NOTE_COLUMNS = "seq, blob_id, kind, covers, size, device_id, created_at";

export class SessionStore {
  constructor(private readonly storage: DurableObjectStorage) {}

  private get sql(): SqlStorage {
    return this.storage.sql;
  }

  // ── The session record ────────────────────────────────────────────────────

  /** Null when this object holds no session. Never creates anything. */
  read(): SessionRecord | null {
    return this.storage.kv.get<SessionRecord>(RECORD_KEY) ?? null;
  }

  write(record: SessionRecord): void {
    this.storage.kv.put(RECORD_KEY, record);
  }

  /** Creates the tables. Called when a session is created, never before. */
  createTables(): void {
    this.sql.exec(SCHEMA);
  }

  /**
   * Brings the tables of a session created by an older version up to date.
   * Additive only; does nothing for an object that holds no session.
   */
  upgradeTables(): void {
    const holdsSession =
      this.sql.exec("SELECT name FROM pragma_table_info('files')").toArray().length > 0;
    if (!holdsSession) return;
    this.sql.exec(NOTE_SCHEMA);
    // Retired note entries gained their size, so that what waits for deletion can be bounded.
    this.addCountColumn("note_garbage", "size");
    // Devices can be put out of the session, to come back only by entering again.
    this.addCountColumn("devices", "outside");
    // Files can have a thumbnail.
    this.addCountColumn("files", "thumb_bytes");
  }

  /** Adds a column of whole numbers, 0 to begin with, to a table that does not have it yet. */
  private addCountColumn(table: "devices" | "files" | "note_garbage", name: string): void {
    const exists = this.sql
      .exec<{ name: string }>("SELECT name FROM pragma_table_info(?)", table)
      .toArray()
      .some((column) => column.name === name);
    if (!exists)
      this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);
  }

  /**
   * Empties every table: devices, files, chunks, downloads and the note's
   * entries. Only the record stays, to finish the purge.
   */
  clearContent(): void {
    for (const table of [
      "downloads",
      "chunks",
      "files",
      "devices",
      "note_entries",
      "note_garbage",
    ]) {
      this.sql.exec(`DELETE FROM ${table}`);
    }
  }

  // ── Devices ───────────────────────────────────────────────────────────────

  addDevice(id: string, ticketHash: string, role: DeviceRow["role"], now: number): void {
    this.sql.exec(
      "INSERT INTO devices (id, ticket_hash, role, created_at) VALUES (?, ?, ?, ?)",
      id,
      ticketHash,
      role,
      now,
    );
  }

  /** A device that is inside. One that was put out is not found until it is back. */
  findDeviceById(id: string): DeviceRow | null {
    const rows = this.sql
      .exec<DeviceRow>("SELECT id, role, created_at FROM devices WHERE id = ? AND outside = 0", id)
      .toArray();
    return rows[0] ?? null;
  }

  /** The device a ticket belongs to, if it is inside. */
  findDevice(ticketHash: string): DeviceRow | null {
    const rows = this.sql
      .exec<DeviceRow>(
        "SELECT id, role, created_at FROM devices WHERE ticket_hash = ? AND outside = 0",
        ticketHash,
      )
      .toArray();
    return rows[0] ?? null;
  }

  /** Puts every device but the owner's out. Their rows stay: each comes back as the device it was. */
  putOutMembers(): void {
    this.sql.exec("UPDATE devices SET outside = 1 WHERE role <> 'owner'");
  }

  /** Whether the ticket belongs to a device that was put out. */
  isOutside(ticketHash: string): boolean {
    return (
      this.sql
        .exec("SELECT 1 FROM devices WHERE ticket_hash = ? AND outside = 1", ticketHash)
        .toArray().length > 0
    );
  }

  /** Whether the ticket belongs to a device other than the owner's, inside or put out. */
  isMember(ticketHash: string): boolean {
    return (
      this.sql
        .exec("SELECT 1 FROM devices WHERE ticket_hash = ? AND role <> 'owner'", ticketHash)
        .toArray().length > 0
    );
  }

  /** Lets the device of a ticket back in. */
  letBackIn(ticketHash: string): void {
    this.sql.exec("UPDATE devices SET outside = 0 WHERE ticket_hash = ?", ticketHash);
  }

  /** Lets every device that was put out back in. */
  letAllBackIn(): void {
    this.sql.exec("UPDATE devices SET outside = 0 WHERE outside = 1");
  }

  // ── Files and chunks ──────────────────────────────────────────────────────

  insertFile(file: Omit<FileRow, "stored_bytes" | "committed" | "state" | "thumb_bytes">): void {
    this.sql.exec(
      `INSERT INTO files (id, device_id, size, chunk_size, chunks, reserved_bytes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      file.id,
      file.device_id,
      file.size,
      file.chunk_size,
      file.chunks,
      file.reserved_bytes,
      file.created_at,
    );
  }

  getFile(id: string): FileRow | null {
    const rows = this.sql
      .exec<FileRow>(`SELECT ${FILE_COLUMNS} FROM files WHERE id = ?`, id)
      .toArray();
    return rows[0] ?? null;
  }

  listFiles(): FileRow[] {
    return this.sql
      .exec<FileRow>(`SELECT ${FILE_COLUMNS} FROM files ORDER BY created_at, id`)
      .toArray();
  }

  /** Removes a file and everything that refers to it. */
  deleteFile(id: string): void {
    this.sql.exec("DELETE FROM chunks WHERE file_id = ?", id);
    this.sql.exec("DELETE FROM downloads WHERE file_id = ?", id);
    this.sql.exec("DELETE FROM files WHERE id = ?", id);
  }

  /**
   * Records a stored chunk. Storing the same index again replaces it, so a
   * retried upload is counted once. Returns the file after the update.
   */
  recordChunk(file: FileRow, index: number, size: number): FileRow {
    const previous = this.sql
      .exec<{ size: number }>(
        "SELECT size FROM chunks WHERE file_id = ? AND idx = ?",
        file.id,
        index,
      )
      .toArray()[0];
    this.sql.exec(
      `INSERT INTO chunks (file_id, idx, size) VALUES (?, ?, ?)
       ON CONFLICT (file_id, idx) DO UPDATE SET size = excluded.size`,
      file.id,
      index,
      size,
    );
    let committed = file.committed;
    if (!previous) committed += 1;
    let state: FileRow["state"] = "uploading";
    if (committed >= file.chunks) state = "complete";
    const updated: FileRow = {
      ...file,
      committed,
      stored_bytes: file.stored_bytes + size - (previous?.size ?? 0),
      state,
    };
    this.sql.exec(
      "UPDATE files SET committed = ?, stored_bytes = ?, state = ? WHERE id = ?",
      updated.committed,
      updated.stored_bytes,
      updated.state,
      file.id,
    );
    return updated;
  }

  hasChunk(fileId: string, index: number): boolean {
    return (
      this.sql.exec("SELECT 1 FROM chunks WHERE file_id = ? AND idx = ?", fileId, index).toArray()
        .length > 0
    );
  }

  /** Records that a file's thumbnail is stored. */
  setThumb(fileId: string, size: number): void {
    this.sql.exec("UPDATE files SET thumb_bytes = ? WHERE id = ?", size, fileId);
  }

  /** Sealed bytes of all the thumbnails. */
  thumbBytes(): number {
    return (
      this.sql.exec<{ n: number | null }>("SELECT SUM(thumb_bytes) AS n FROM files").one().n ?? 0
    );
  }

  /** One bit per chunk, least significant bit first: set when the chunk is stored. */
  committedBitmap(file: FileRow): Uint8Array {
    const bitmap = new Uint8Array(Math.ceil(file.chunks / 8));
    for (const row of this.sql.exec<{ idx: number }>(
      "SELECT idx FROM chunks WHERE file_id = ?",
      file.id,
    )) {
      bitmap[row.idx >> 3] = bitmap[row.idx >> 3]! | (1 << (row.idx & 7));
    }
    return bitmap;
  }

  // ── Downloads ─────────────────────────────────────────────────────────────

  hasDownload(deviceId: string, fileId: string): boolean {
    return (
      this.sql
        .exec("SELECT 1 FROM downloads WHERE device_id = ? AND file_id = ?", deviceId, fileId)
        .toArray().length > 0
    );
  }

  addDownload(deviceId: string, fileId: string, now: number): void {
    this.sql.exec(
      "INSERT INTO downloads (device_id, file_id, started_at) VALUES (?, ?, ?)",
      deviceId,
      fileId,
      now,
    );
  }

  completeDownload(deviceId: string, fileId: string, now: number): void {
    this.sql.exec(
      `UPDATE downloads SET completed_at = ?
        WHERE device_id = ? AND file_id = ? AND completed_at IS NULL`,
      now,
      deviceId,
      fileId,
    );
  }

  /** Downloads that started and have not reported completion. */
  openDownloads(): number {
    return this.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM downloads WHERE completed_at IS NULL")
      .one().n;
  }

  // ── The shared note ───────────────────────────────────────────────────────

  /** The stored entries, oldest first: at most one snapshot, then the edits after it. */
  noteEntries(): NoteRow[] {
    return this.sql
      .exec<NoteRow>(`SELECT ${NOTE_COLUMNS} FROM note_entries ORDER BY seq`)
      .toArray();
  }

  /**
   * The log's numbers. The newest entry is never removed (a snapshot is added
   * before the entries it replaces go), so the highest stored `seq` is also
   * the last one ever given out.
   */
  noteStats(): NoteStats {
    const totals = this.sql
      .exec<{ last: number | null; entries: number; bytes: number | null }>(
        "SELECT MAX(seq) AS last, COUNT(*) AS entries, SUM(size) AS bytes FROM note_entries",
      )
      .one();
    const updates = this.sql
      .exec<{ n: number; bytes: number | null }>(
        "SELECT COUNT(*) AS n, SUM(size) AS bytes FROM note_entries WHERE kind = 'update'",
      )
      .one();
    const snapshot = this.sql
      .exec<{ covers: number | null }>(
        "SELECT MAX(covers) AS covers FROM note_entries WHERE kind = 'snapshot'",
      )
      .one();
    const garbage = this.sql
      .exec<{ bytes: number | null }>("SELECT SUM(size) AS bytes FROM note_garbage")
      .one();
    return {
      last: totals.last ?? 0,
      entries: totals.entries,
      bytes: totals.bytes ?? 0,
      updates: updates.n,
      updateBytes: updates.bytes ?? 0,
      covers: snapshot.covers ?? 0,
      garbageBytes: garbage.bytes ?? 0,
    };
  }

  insertNoteEntry(row: NoteRow): void {
    this.sql.exec(
      `INSERT INTO note_entries (${NOTE_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      row.seq,
      row.blob_id,
      row.kind,
      row.covers,
      row.size,
      row.device_id,
      row.created_at,
    );
  }

  /**
   * Stores a snapshot and retires what it replaces: every edit up to its
   * `covers` and any older snapshot. Retired blobs stay readable until
   * `deleteAfter`, for reads that listed them a moment ago. Returns their ids.
   */
  addNoteSnapshot(row: NoteRow, deleteAfter: number): string[] {
    this.insertNoteEntry(row);
    const retired = this.sql
      .exec<{ blob_id: string }>(
        "SELECT blob_id FROM note_entries WHERE seq <> ? AND seq <= ?",
        row.seq,
        row.covers,
      )
      .toArray()
      .map((entry) => entry.blob_id);
    const olderSnapshots = this.sql
      .exec<{ blob_id: string }>(
        "SELECT blob_id FROM note_entries WHERE kind = 'snapshot' AND seq <> ? AND seq > ?",
        row.seq,
        row.covers,
      )
      .toArray()
      .map((entry) => entry.blob_id);
    const ids = [...retired, ...olderSnapshots];
    for (const id of ids) {
      this.sql.exec(
        `INSERT INTO note_garbage (blob_id, delete_after, size)
         SELECT blob_id, ?, size FROM note_entries WHERE blob_id = ?
         ON CONFLICT (blob_id) DO NOTHING`,
        deleteAfter,
        id,
      );
      this.sql.exec("DELETE FROM note_entries WHERE blob_id = ?", id);
    }
    return ids;
  }

  /** Retired note blobs whose grace time is over, at most `limit`. */
  dueNoteGarbage(now: number, limit: number): string[] {
    return this.sql
      .exec<{ blob_id: string }>(
        "SELECT blob_id FROM note_garbage WHERE delete_after <= ? ORDER BY delete_after LIMIT ?",
        now,
        limit,
      )
      .toArray()
      .map((row) => row.blob_id);
  }

  removeNoteGarbage(ids: readonly string[]): void {
    for (const id of ids) this.sql.exec("DELETE FROM note_garbage WHERE blob_id = ?", id);
  }

  /** When the next retired note blob may be deleted. Null when there is none. */
  nextNoteGarbageAt(): number | null {
    return this.sql
      .exec<{ at: number | null }>("SELECT MIN(delete_after) AS at FROM note_garbage")
      .one().at;
  }
}
