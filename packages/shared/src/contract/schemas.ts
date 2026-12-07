import {
  ACCESS_TOKEN_BYTES,
  FILE_ID_BYTES,
  MAX_CHUNK_SIZE,
  MAX_SEALED_META_BYTES,
  MAX_SEALED_NOTE_BYTES,
  MAX_SEALED_SIGNAL_BYTES,
  MIN_CHUNK_SIZE,
  OPEN_SECRET_BYTES,
  PEER_ID_BYTES,
  WRAPPED_KEY_BYTES,
} from "../protocol";
import { PASS_KEY_ALPHABET } from "./pass-key";
import { PlusPrice } from "./plus";
import { z } from "./zod";

/** Length of the unpadded base64url encoding of `bytes` bytes. */
function base64UrlLength(bytes: number): number {
  return Math.ceil((bytes * 4) / 3);
}

const BASE64URL = /^[A-Za-z0-9_-]*$/;

/** Base64url text that decodes to exactly `bytes` bytes. */
function fixedBase64Url(bytes: number) {
  return z.string().length(base64UrlLength(bytes)).regex(BASE64URL);
}

const SHA256_BYTES = 32;

export const SessionCode = z.string().regex(/^[1-9][0-9]{7}$/);

/** A file id: 16 random bytes as lowercase hexadecimal. */
export const FileId = z.string().regex(new RegExp(`^[0-9a-f]{${FILE_ID_BYTES * 2}}$`));

const UnixMillis = z.number().int().nonnegative();
const Count = z.number().int().nonnegative();

export const PasswordKdfWire = z.object({
  algorithm: z.literal("argon2id"),
  memoryKiB: z.number().int().positive(),
  passes: z.number().int().positive(),
  parallelism: z.number().int().positive(),
  salt: z.string().min(base64UrlLength(16)).max(base64UrlLength(64)).regex(BASE64URL),
});
export type PasswordKdfWire = z.infer<typeof PasswordKdfWire>;

export const PasswordSlotWire = z.object({
  kind: z.literal("password"),
  kdf: PasswordKdfWire,
  verifier: fixedBase64Url(SHA256_BYTES),
  wrappedKey: fixedBase64Url(WRAPPED_KEY_BYTES),
});

/** The slot of an end-to-end session. The link secret is not in it: it stays after `#` in the share link. */
export const LinkSlotWire = z.object({
  kind: z.literal("link"),
  verifier: fixedBase64Url(SHA256_BYTES),
  wrappedKey: fixedBase64Url(WRAPPED_KEY_BYTES),
});

/** A session the code alone opens. The server keeps `secret` and hands it over on entry. */
export const OpenSlotWire = z.object({
  kind: z.literal("open"),
  secret: fixedBase64Url(OPEN_SECRET_BYTES),
  wrappedKey: fixedBase64Url(WRAPPED_KEY_BYTES),
});

/** A key slot as the creating browser sends it. See `KeySlot` in the protocol package. */
export const KeySlotWire = z.discriminatedUnion("kind", [
  PasswordSlotWire,
  LinkSlotWire,
  OpenSlotWire,
]);
export type KeySlotWire = z.infer<typeof KeySlotWire>;

/**
 * What a session may use. Fixed when the session is created, from its plan.
 * Plans differ in space and lifetime only: any number of devices may enter a
 * session, and download its files any number of times.
 */
export const Limits = z.object({
  /** Sealed bytes the session may hold at one time. A file may take all of it. */
  maxSessionBytes: Count,
});
export type Limits = z.infer<typeof Limits>;

export const Usage = z.object({
  bytes: Count,
  files: Count,
  devices: Count,
  downloads: Count,
});
export type Usage = z.infer<typeof Usage>;

// ── Plans and keys ──────────────────────────────────────────────────────────

/** A key as it travels in a request body. The server normalises it; see `normalizePassKey`. */
const PassKeyText = z.string().min(1).max(64);

/**
 * The paid plan, as the web app presents it. A key is bought for a number of
 * days and an amount of space, both chosen by the buyer within what is offered
 * here; the price follows the choice (see `plusPrice`).
 */
export const UpgradeInfo = z.object({
  planId: z.string(),
  /**
   * How this instance takes payment. `none`: the plan is shown, not sold.
   * `simulated`: a stand-in for development, in which no money moves.
   * `sepay`: a bank transfer by VietQR, which SePay reports when it arrives.
   */
  payment: z.enum(["none", "simulated", "sepay"]),
  /** Devices a key may be active on at the same time. */
  passDevices: Count,
  /** The whole days a key may be bought for, from `min` to `max`. */
  days: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }),
  /** The amounts of space a key may be bought with, in sealed bytes, smallest first. */
  storageSteps: z.array(Count).min(1),
  price: PlusPrice,
});
export type UpgradeInfo = z.infer<typeof UpgradeInfo>;

export const PassDevice = z.object({
  id: z.string(),
  /** What the device called itself when it was added, such as "Chrome · macOS". */
  label: z.string(),
  createdAt: UnixMillis,
  lastSeenAt: UnixMillis,
  /** True for the device that asked. */
  current: z.boolean(),
});
export type PassDevice = z.infer<typeof PassDevice>;

/** A plan key, as the devices it is active on see it. */
export const PassView = z.object({
  planId: z.string(),
  state: z.enum(["active", "expired"]),
  expiresAt: UnixMillis,
  /** What a session created with the key gets. */
  limits: Limits,
  maxDevices: Count,
  /**
   * Sealed bytes the key's sessions have sent, and how much they may send
   * together. A deleted file still counts, except what of it never arrived.
   */
  storage: z.object({ used: Count, max: Count }),
  devices: z.array(PassDevice),
});
export type PassView = z.infer<typeof PassView>;

export const PassKeyRequest = z.object({ key: PassKeyText });
export type PassKeyRequest = z.infer<typeof PassKeyRequest>;

export const ActivatePassRequest = z.object({
  key: PassKeyText,
  label: z.string().trim().min(1).max(60),
});
export type ActivatePassRequest = z.infer<typeof ActivatePassRequest>;

export const ActivatePassResponse = z.object({
  /** Credential of this device for the key. Shown once. */
  token: z.string(),
  pass: PassView,
});
export type ActivatePassResponse = z.infer<typeof ActivatePassResponse>;

/** Signs a device out of a key: with the key itself, or (when null) with a device token of the same key. */
export const RevokeDeviceRequest = z.object({ key: PassKeyText.nullable().default(null) });
export type RevokeDeviceRequest = z.infer<typeof RevokeDeviceRequest>;

/** The code the chat gives a conversation, by which the server names it there. */
export const ChatRef = z.string().regex(new RegExp(`^SX[${PASS_KEY_ALPHABET}]{8}$`));
export type ChatRef = z.infer<typeof ChatRef>;

/** Buys a new key for `days` days with `storageBytes` of space, both among those `UpgradeInfo` offers. */
export const OrderRequest = z.object({
  days: z.number().int().positive().max(3650),
  storageBytes: Count,
  /** The conversation in the chat it is bought in, which is told once it is paid. */
  chatRef: ChatRef.optional(),
});
export type OrderRequest = z.infer<typeof OrderRequest>;

/** What the buyer is shown to pay an order. */
export const PaymentInstructions = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("simulated") }),
  /**
   * A bank transfer of exactly `amountVnd` to the account, with `memo` as its
   * content: what the transfer is matched to the order by. `qr` fills all of
   * it in when a banking or wallet app scans it.
   */
  z.object({
    kind: z.literal("transfer"),
    bankName: z.string(),
    accountNumber: z.string(),
    accountName: z.string(),
    amountVnd: Count,
    memo: z.string(),
    /** VietQR text of the transfer, shown as a QR code. */
    qr: z.string(),
  }),
]);
export type PaymentInstructions = z.infer<typeof PaymentInstructions>;

/** Where an order stands: waiting for its payment, or paid (its key works from then on). */
export const OrderStatus = z.object({ state: z.enum(["pending", "paid"]) });
export type OrderStatus = z.infer<typeof OrderStatus>;

export const OrderResponse = z.object({
  orderId: z.string(),
  /** Short code that identifies the order to a person, and later in a bank transfer. */
  reference: z.string(),
  /** What the server priced the choice at. A payment settles the order only for exactly this. */
  amountVnd: Count,
  days: z.number().int().positive(),
  storageBytes: Count,
  /** The key the order buys, valid once the order is paid. Shown once. */
  key: z.string(),
  payment: PaymentInstructions,
});
export type OrderResponse = z.infer<typeof OrderResponse>;

// ── Sponsor ─────────────────────────────────────────────────────────────────

/** A sponsor's id. Its logo's path is built from it. */
export const SponsorId = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/);

/** An absolute address whose scheme is one of `protocols`, such as `"https:"`. */
function addressWith(protocols: readonly string[]) {
  return z
    .string()
    .max(500)
    .refine((value) => {
      try {
        return protocols.includes(new URL(value).protocol);
      } catch {
        return false;
      }
    });
}

/**
 * Who pays for this instance's free sessions now. The web app shows the name
 * and a logo that this origin serves, and links to `url`. Nothing of the
 * sponsor's is loaded until a visitor follows that link.
 */
export const Sponsor = z.object({
  id: SponsorId,
  name: z.string().min(1).max(60),
  /** Where the link goes. Only https, so a sponsor row cannot carry a script address. */
  url: addressWith(["https:"]),
});
export type Sponsor = z.infer<typeof Sponsor>;

/**
 * How to give something towards running this instance: a bank transfer to the
 * account its payment provider receives on, with `memo` as the content that
 * marks it as a donation. The page builds the VietQR code itself, with the
 * amount the giver picks or none.
 */
export const Donation = z.object({
  bankName: z.string().min(1).max(60),
  /** The bank's six-digit BIN (its NAPAS acquirer id), which the QR code names. */
  bankBin: z.string().regex(/^\d{6}$/),
  accountNumber: z.string().regex(/^[0-9A-Za-z]{1,19}$/),
  /** The account holder's name as the bank shows it. */
  accountName: z.string().min(1).max(100),
  /** The transfer's content: letters, digits and spaces, as banks keep only these. */
  memo: z.string().regex(/^[0-9A-Za-z ]{1,25}$/),
});
export type Donation = z.infer<typeof Donation>;

/** What the sponsor slot and the support dialog show. */
export const Sponsorship = z.object({
  /** Null when no sponsor's period covers now. */
  sponsor: Sponsor.nullable(),
  /** Where to ask about sponsoring, an https or mailto address. Null when no sponsor is invited. */
  contact: addressWith(["https:", "mailto:"]).nullable(),
  /** Null when the instance takes no donations by transfer. */
  donation: Donation.nullable(),
});
export type Sponsorship = z.infer<typeof Sponsorship>;

// ── Public configuration ────────────────────────────────────────────────────

export const ConfigResponse = z.object({
  /** How the bot check is done. `none` means no check is required. */
  botCheck: z.object({
    provider: z.enum(["none", "turnstile"]),
    siteKey: z.string().nullable(),
    /**
     * The page that runs the check, on an origin of its own (so that the
     * widget's script cannot reach anything the app stores). Null when no
     * check is required.
     */
    page: z.url({ protocol: /^https?$/ }).nullable(),
  }),
  /** Limits a new session gets. */
  limits: Limits,
  /** Lifetime of a new session, in seconds. */
  ttlSeconds: Count,
  /**
   * What sessions without a key may upload in a UTC day: all of them together,
   * and from one network. Past either, they take no new files until the next day.
   */
  freeDaily: z.object({ totalBytes: Count, networkBytes: Count }),
  /** The paid plan, or null when this instance offers none. */
  upgrade: UpgradeInfo.nullable(),
  sponsorship: Sponsorship,
  /**
   * Whether the law of the visitor's country asks for consent before a site
   * measures its visitors (the EEA, the UK, Switzerland), or the server
   * cannot tell the country. The app then loads no analytics until the
   * visitor allows it. Worked out per request and never stored.
   */
  consentRequired: z.boolean(),
});
export type ConfigResponse = z.infer<typeof ConfigResponse>;

export const ClearanceRequest = z.object({ token: z.string().min(1).max(2048) });

// ── Creating and entering a session ─────────────────────────────────────────

export const CreateSessionRequest = z.object({
  slot: KeySlotWire,
  /** Destroy the session after this many file downloads. Null keeps it until it expires. */
  burnAfterDownloads: z.number().int().min(1).max(10_000).nullable(),
  /**
   * Whether devices other than the owner may add and delete files and edit
   * the Text. When false they only download and read. Absent means false.
   */
  membersEdit: z.boolean().optional(),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequest>;

export const CreateSessionResponse = z.object({
  code: SessionCode,
  /** Credential of this device, with the owner role. Shown once. */
  ticket: z.string(),
  expiresAt: UnixMillis,
  limits: Limits,
  planId: z.string(),
});
export type CreateSessionResponse = z.infer<typeof CreateSessionResponse>;

/**
 * What a visitor needs before entering. Answered for every well-formed code,
 * existing or not, so the answer alone does not reveal whether a session
 * exists: `open` means "try entering with the code".
 */
export const AccessInfoResponse = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("password"), kdf: PasswordKdfWire }),
  z.object({ kind: z.literal("link") }),
  z.object({ kind: z.literal("open") }),
]);
export type AccessInfoResponse = z.infer<typeof AccessInfoResponse>;

export const JoinRequest = z.object({
  /** Proof of the password or link secret. Left out to enter an open session with its code alone. */
  accessToken: fixedBase64Url(ACCESS_TOKEN_BYTES).optional(),
});
export type JoinRequest = z.infer<typeof JoinRequest>;

export const JoinResponse = z
  .object({
    kind: z.enum(["password", "link", "open"]),
    wrappedKey: fixedBase64Url(WRAPPED_KEY_BYTES),
    /** For an open session only: the secret that unwraps `wrappedKey` (see `deriveOpenKek`). */
    secret: fixedBase64Url(OPEN_SECRET_BYTES).optional(),
    /** Credential of this device, with the member role. Shown once. */
    ticket: z.string(),
    expiresAt: UnixMillis,
  })
  .refine((joined) => (joined.kind === "open") === (joined.secret !== undefined), {
    message: "an open session comes with its secret, and only an open session",
  });
export type JoinResponse = z.infer<typeof JoinResponse>;

// ── Inside a session ────────────────────────────────────────────────────────

export const FileEntry = z.object({
  id: FileId,
  chunkSize: z.number().int().min(MIN_CHUNK_SIZE).max(MAX_CHUNK_SIZE),
  chunks: z.number().int().positive(),
  /** Chunks stored so far. Equal to `chunks` once the file is complete. */
  committed: Count,
  /** Sealed bytes stored so far. */
  storedBytes: Count,
  state: z.enum(["uploading", "complete"]),
  /** Sealed metadata (name, size, type), readable only with the session key. */
  meta: z.string().max(base64UrlLength(MAX_SEALED_META_BYTES)).regex(BASE64URL),
  /** True when the calling device declared this file. */
  mine: z.boolean(),
  createdAt: UnixMillis,
  /** Whether the file has a thumbnail (`routes.thumb`). Absent from servers that know none. */
  thumb: z.boolean().optional(),
});
export type FileEntry = z.infer<typeof FileEntry>;

export const SessionView = z.object({
  code: SessionCode,
  state: z.enum(["active", "locked"]),
  role: z.enum(["owner", "member"]),
  kind: z.enum(["password", "link", "open"]),
  /** The plan the session was created with: the default plan, or the paid one of a key. */
  planId: z.string(),
  createdAt: UnixMillis,
  expiresAt: UnixMillis,
  limits: Limits,
  usage: Usage,
  burnAfterDownloads: z.number().int().positive().nullable(),
  /** Whether devices other than the owner may add and delete files and edit the Text. */
  membersEdit: z.boolean(),
  /**
   * Owner only: wrong passwords or links tried since the owner last looked,
   * and whether new entries are currently refused because of them.
   */
  attempts: z.object({ failed: Count, blocked: z.boolean() }).nullable(),
  files: z.array(FileEntry),
  /**
   * The last entry of the shared note the server has accepted (0 while the
   * note is empty). A device whose event stream is down learns from it that
   * the note changed.
   */
  noteLast: Count,
});
export type SessionView = z.infer<typeof SessionView>;

/** What the owner may change while the session runs. */
export const UpdateSessionRequest = z.object({
  /** Whether devices other than the owner may add and delete files and edit the Text. */
  membersEdit: z.boolean(),
});
export type UpdateSessionRequest = z.infer<typeof UpdateSessionRequest>;

/**
 * The session's key slot, for its owner, who unwraps the session key from it to
 * wrap the key again for another way in. The verifier stays with the server.
 */
export const SlotResponse = z.discriminatedUnion("kind", [
  PasswordSlotWire.omit({ verifier: true }),
  LinkSlotWire.omit({ verifier: true }),
  OpenSlotWire,
]);
export type SlotResponse = z.infer<typeof SlotResponse>;

/**
 * The slot that takes the place of the session's own: the session is entered
 * with this password from now on, or with its code alone. A password puts every
 * device but the owner's out (`ENTER_AGAIN`).
 *
 * Never a link slot: end to end says the server could not open the session at
 * any time, which a session that was open once cannot say.
 */
export const ReplaceSlotRequest = z.object({
  slot: z.discriminatedUnion("kind", [PasswordSlotWire, OpenSlotWire]),
});
export type ReplaceSlotRequest = z.infer<typeof ReplaceSlotRequest>;

export const DeclareFileRequest = z.object({
  fileId: FileId,
  chunkSize: z.number().int().min(MIN_CHUNK_SIZE).max(MAX_CHUNK_SIZE),
  chunks: z.number().int().positive(),
  /** Plaintext size in bytes. The server uses it for limits only and cannot verify it. */
  size: Count,
  meta: z.string().min(1).max(base64UrlLength(MAX_SEALED_META_BYTES)).regex(BASE64URL),
});
export type DeclareFileRequest = z.infer<typeof DeclareFileRequest>;

/** Files one request may delete. A client deletes more in several requests. */
export const MAX_FILES_PER_DELETE = 500;

/**
 * Files to delete at once. Files already gone are skipped; the others are
 * deleted together, or none is when the device may not delete one of them.
 */
export const DeleteFilesRequest = z.object({
  fileIds: z.array(FileId).min(1).max(MAX_FILES_PER_DELETE),
});
export type DeleteFilesRequest = z.infer<typeof DeleteFilesRequest>;

/** Permission to upload the chunks of one file for a short time. */
export const GrantResponse = z.object({
  grant: z.string(),
  grantExpiresAt: UnixMillis,
});
export type GrantResponse = z.infer<typeof GrantResponse>;

export const UploadStatusResponse = z.object({
  chunks: z.number().int().positive(),
  /** Bitmap of stored chunks, least significant bit first, base64url. */
  committed: z.string().regex(BASE64URL),
});
export type UploadStatusResponse = z.infer<typeof UploadStatusResponse>;

// ── The shared note ─────────────────────────────────────────────────────────

/** A sealed note message (docs/PROTOCOL.md, section 11), base64url. The server cannot open it. */
const SealedNote = z.string().min(1).max(base64UrlLength(MAX_SEALED_NOTE_BYTES)).regex(BASE64URL);

/** Where an entry sits in the note's log: the server numbers entries in the order it accepts them. */
const NoteSeq = z.number().int().positive();

/** Entries the server keeps at most; past that it asks for a snapshot first. */
export const MAX_NOTE_ENTRIES = 512;

/**
 * One stored entry of the note: an edit, or a snapshot that merges every
 * entry before it. A device applies all of them; order does not matter.
 */
export const NoteEntry = z.object({ seq: NoteSeq, data: SealedNote });
export type NoteEntry = z.infer<typeof NoteEntry>;

/** The note as the server stores it. */
export const NoteResponse = z.object({
  /** The last entry the server accepted, kept or merged into a snapshot since. 0 for an empty note. */
  last: Count,
  entries: z.array(NoteEntry).max(MAX_NOTE_ENTRIES),
});
export type NoteResponse = z.infer<typeof NoteResponse>;

export const NoteWriteResponse = z.object({
  seq: NoteSeq,
  /** The log has grown long: the writer should store a snapshot. */
  compact: z.boolean(),
});
export type NoteWriteResponse = z.infer<typeof NoteWriteResponse>;

// ── Abuse reports ───────────────────────────────────────────────────────────

export const ReportReason = z.enum(["malware", "illegal", "phishing", "copyright", "other"]);
export type ReportReason = z.infer<typeof ReportReason>;

export const ReportRequest = z.object({
  code: SessionCode,
  reason: ReportReason,
  details: z.string().max(4000).default(""),
  /** How to reach the reporter. Optional. */
  contact: z.string().max(320).default(""),
  /**
   * Optional proof that the reporter could enter the session. A report with a
   * valid token is marked verified, which lets it be acted on faster.
   */
  accessToken: fixedBase64Url(ACCESS_TOKEN_BYTES).nullable().default(null),
});
export type ReportRequest = z.infer<typeof ReportRequest>;

// ── Events ──────────────────────────────────────────────────────────────────

/** The id a device takes for one connection to the event stream: 16 random bytes as hexadecimal. */
export const PeerId = z.string().regex(new RegExp(`^[0-9a-f]{${PEER_ID_BYTES * 2}}$`));

/** Answer to `routes.source`: whether that connection belongs to the file's uploader. */
export const SourceResponse = z.object({ uploader: z.boolean() });
export type SourceResponse = z.infer<typeof SourceResponse>;

/** A sealed signalling message (docs/PROTOCOL.md, section 10). The server only passes it on. */
const SealedSignal = z
  .string()
  .min(1)
  .max(base64UrlLength(MAX_SEALED_SIGNAL_BYTES))
  .regex(BASE64URL);

/** Something about the session changed; refetch it. */
export const NoticeEvent = z.object({
  type: z.enum(["changed", "locked", "unlocked", "destroyed"]),
});
export type NoticeEvent = z.infer<typeof NoticeEvent>;

/**
 * The connections that have the local-network view open, sent to every
 * connection when it connects and whenever that set changes. `self` is the
 * receiving connection's own id while it is in the view, null otherwise;
 * `peers` are the others in it.
 */
export const LanEvent = z.object({
  type: z.literal("lan"),
  self: PeerId.nullable(),
  peers: z.array(PeerId).max(64),
});
export type LanEvent = z.infer<typeof LanEvent>;

/** A signalling message from another connection of the session. */
export const SignalEvent = z.object({
  type: z.literal("signal"),
  from: PeerId,
  data: SealedSignal,
});
export type SignalEvent = z.infer<typeof SignalEvent>;

/**
 * An entry the server just accepted into the shared note, sent to every
 * device allowed to read it. `data` is the sealed edit, or null for a
 * snapshot, which only merges entries the devices already have.
 */
export const NoteEvent = z.object({
  type: z.literal("note"),
  seq: NoteSeq,
  data: SealedNote.nullable(),
});
export type NoteEvent = z.infer<typeof NoteEvent>;

/** What the server sends on the event stream. */
export const SessionEvent = z.union([NoticeEvent, LanEvent, SignalEvent, NoteEvent]);
export type SessionEvent = z.infer<typeof SessionEvent>;

/**
 * What a device may send on the event stream: join or leave the local-network
 * view, or a sealed signalling message for one connection that is in it.
 */
export const StreamMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("lan"), on: z.boolean() }),
  z.object({ type: z.literal("signal"), to: PeerId, data: SealedSignal }),
]);
export type StreamMessage = z.infer<typeof StreamMessage>;

/** WebSocket subprotocol name. The ticket travels as the second subprotocol entry. */
export const EVENTS_SUBPROTOCOL = "onesend.events.v1";
