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

function base64UrlLength(bytes: number): number {
  return Math.ceil((bytes * 4) / 3);
}

const BASE64URL = /^[A-Za-z0-9_-]*$/;

function fixedBase64Url(bytes: number) {
  return z.string().length(base64UrlLength(bytes)).regex(BASE64URL);
}

const SHA256_BYTES = 32;

export const SessionCode = z.string().regex(/^[1-9][0-9]{7}$/);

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

export const LinkSlotWire = z.object({
  kind: z.literal("link"),
  verifier: fixedBase64Url(SHA256_BYTES),
  wrappedKey: fixedBase64Url(WRAPPED_KEY_BYTES),
});

export const OpenSlotWire = z.object({
  kind: z.literal("open"),
  secret: fixedBase64Url(OPEN_SECRET_BYTES),
  wrappedKey: fixedBase64Url(WRAPPED_KEY_BYTES),
});

export const KeySlotWire = z.discriminatedUnion("kind", [
  PasswordSlotWire,
  LinkSlotWire,
  OpenSlotWire,
]);
export type KeySlotWire = z.infer<typeof KeySlotWire>;

export const Limits = z.object({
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

const PassKeyText = z.string().min(1).max(64);

export const UpgradeInfo = z.object({
  planId: z.string(),
  payment: z.enum(["none", "simulated", "sepay"]),
  passDevices: Count,
  days: z.object({ min: z.number().int().positive(), max: z.number().int().positive() }),
  storageSteps: z.array(Count).min(1),
  price: PlusPrice,
});
export type UpgradeInfo = z.infer<typeof UpgradeInfo>;

export const PassDevice = z.object({
  id: z.string(),
  label: z.string(),
  createdAt: UnixMillis,
  lastSeenAt: UnixMillis,
  current: z.boolean(),
});
export type PassDevice = z.infer<typeof PassDevice>;

export const PassView = z.object({
  planId: z.string(),
  state: z.enum(["active", "expired"]),
  expiresAt: UnixMillis,
  limits: Limits,
  maxDevices: Count,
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
  token: z.string(),
  pass: PassView,
});
export type ActivatePassResponse = z.infer<typeof ActivatePassResponse>;

export const RevokeDeviceRequest = z.object({ key: PassKeyText.nullable().default(null) });
export type RevokeDeviceRequest = z.infer<typeof RevokeDeviceRequest>;

export const ChatRef = z.string().regex(new RegExp(`^SX[${PASS_KEY_ALPHABET}]{8}$`));
export type ChatRef = z.infer<typeof ChatRef>;

export const OrderRequest = z.object({
  days: z.number().int().positive().max(3650),
  storageBytes: Count,
  chatRef: ChatRef.optional(),
});
export type OrderRequest = z.infer<typeof OrderRequest>;

export const PaymentInstructions = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("simulated") }),
  z.object({
    kind: z.literal("transfer"),
    bankName: z.string(),
    accountNumber: z.string(),
    accountName: z.string(),
    amountVnd: Count,
    memo: z.string(),
    qr: z.string(),
  }),
]);
export type PaymentInstructions = z.infer<typeof PaymentInstructions>;

export const OrderStatus = z.object({ state: z.enum(["pending", "paid"]) });
export type OrderStatus = z.infer<typeof OrderStatus>;

export const OrderResponse = z.object({
  orderId: z.string(),
  reference: z.string(),
  amountVnd: Count,
  days: z.number().int().positive(),
  storageBytes: Count,
  key: z.string(),
  payment: PaymentInstructions,
});
export type OrderResponse = z.infer<typeof OrderResponse>;

export const SponsorId = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/);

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

export const Sponsor = z.object({
  id: SponsorId,
  name: z.string().min(1).max(60),
  url: addressWith(["https:"]),
});
export type Sponsor = z.infer<typeof Sponsor>;

export const Donation = z.object({
  bankName: z.string().min(1).max(60),
  bankBin: z.string().regex(/^\d{6}$/),
  accountNumber: z.string().regex(/^[0-9A-Za-z]{1,19}$/),
  accountName: z.string().min(1).max(100),
  memo: z.string().regex(/^[0-9A-Za-z ]{1,25}$/),
});
export type Donation = z.infer<typeof Donation>;

export const Sponsorship = z.object({
  sponsor: Sponsor.nullable(),
  contact: addressWith(["https:", "mailto:"]).nullable(),
  donation: Donation.nullable(),
});
export type Sponsorship = z.infer<typeof Sponsorship>;

export const ConfigResponse = z.object({
  botCheck: z.object({
    provider: z.enum(["none", "turnstile"]),
    siteKey: z.string().nullable(),
    page: z.url({ protocol: /^https?$/ }).nullable(),
  }),
  limits: Limits,
  ttlSeconds: Count,
  freeDaily: z.object({ totalBytes: Count, networkBytes: Count }),
  upgrade: UpgradeInfo.nullable(),
  sponsorship: Sponsorship,
  consentRequired: z.boolean(),
});
export type ConfigResponse = z.infer<typeof ConfigResponse>;

export const ClearanceRequest = z.object({ token: z.string().min(1).max(2048) });

export const CreateSessionRequest = z.object({
  slot: KeySlotWire,
  burnAfterDownloads: z.number().int().min(1).max(10_000).nullable(),
  membersEdit: z.boolean().optional(),
});
export type CreateSessionRequest = z.infer<typeof CreateSessionRequest>;

export const CreateSessionResponse = z.object({
  code: SessionCode,
  ticket: z.string(),
  expiresAt: UnixMillis,
  limits: Limits,
  planId: z.string(),
});
export type CreateSessionResponse = z.infer<typeof CreateSessionResponse>;

export const AccessInfoResponse = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("password"), kdf: PasswordKdfWire }),
  z.object({ kind: z.literal("link") }),
  z.object({ kind: z.literal("open") }),
]);
export type AccessInfoResponse = z.infer<typeof AccessInfoResponse>;

export const JoinRequest = z.object({
  accessToken: fixedBase64Url(ACCESS_TOKEN_BYTES).optional(),
});
export type JoinRequest = z.infer<typeof JoinRequest>;

export const JoinResponse = z
  .object({
    kind: z.enum(["password", "link", "open"]),
    wrappedKey: fixedBase64Url(WRAPPED_KEY_BYTES),
    secret: fixedBase64Url(OPEN_SECRET_BYTES).optional(),
    ticket: z.string(),
    expiresAt: UnixMillis,
  })
  .refine((joined) => (joined.kind === "open") === (joined.secret !== undefined), {
    message: "an open session comes with its secret, and only an open session",
  });
export type JoinResponse = z.infer<typeof JoinResponse>;

export const FileEntry = z.object({
  id: FileId,
  chunkSize: z.number().int().min(MIN_CHUNK_SIZE).max(MAX_CHUNK_SIZE),
  chunks: z.number().int().positive(),
  committed: Count,
  storedBytes: Count,
  state: z.enum(["uploading", "complete"]),
  meta: z.string().max(base64UrlLength(MAX_SEALED_META_BYTES)).regex(BASE64URL),
  mine: z.boolean(),
  createdAt: UnixMillis,
  thumb: z.boolean().optional(),
});
export type FileEntry = z.infer<typeof FileEntry>;

export const SessionView = z.object({
  code: SessionCode,
  state: z.enum(["active", "locked"]),
  role: z.enum(["owner", "member"]),
  kind: z.enum(["password", "link", "open"]),
  planId: z.string(),
  createdAt: UnixMillis,
  expiresAt: UnixMillis,
  limits: Limits,
  usage: Usage,
  burnAfterDownloads: z.number().int().positive().nullable(),
  membersEdit: z.boolean(),
  attempts: z.object({ failed: Count, blocked: z.boolean() }).nullable(),
  files: z.array(FileEntry),
  noteLast: Count,
});
export type SessionView = z.infer<typeof SessionView>;

export const UpdateSessionRequest = z.object({
  membersEdit: z.boolean(),
});
export type UpdateSessionRequest = z.infer<typeof UpdateSessionRequest>;

export const SlotResponse = z.discriminatedUnion("kind", [
  PasswordSlotWire.omit({ verifier: true }),
  LinkSlotWire.omit({ verifier: true }),
  OpenSlotWire,
]);
export type SlotResponse = z.infer<typeof SlotResponse>;

export const ReplaceSlotRequest = z.object({
  slot: z.discriminatedUnion("kind", [PasswordSlotWire, OpenSlotWire]),
});
export type ReplaceSlotRequest = z.infer<typeof ReplaceSlotRequest>;

export const DeclareFileRequest = z.object({
  fileId: FileId,
  chunkSize: z.number().int().min(MIN_CHUNK_SIZE).max(MAX_CHUNK_SIZE),
  chunks: z.number().int().positive(),
  size: Count,
  meta: z.string().min(1).max(base64UrlLength(MAX_SEALED_META_BYTES)).regex(BASE64URL),
});
export type DeclareFileRequest = z.infer<typeof DeclareFileRequest>;

export const MAX_FILES_PER_DELETE = 500;

export const DeleteFilesRequest = z.object({
  fileIds: z.array(FileId).min(1).max(MAX_FILES_PER_DELETE),
});
export type DeleteFilesRequest = z.infer<typeof DeleteFilesRequest>;

export const GrantResponse = z.object({
  grant: z.string(),
  grantExpiresAt: UnixMillis,
});
export type GrantResponse = z.infer<typeof GrantResponse>;

export const UploadStatusResponse = z.object({
  chunks: z.number().int().positive(),
  committed: z.string().regex(BASE64URL),
});
export type UploadStatusResponse = z.infer<typeof UploadStatusResponse>;

const SealedNote = z.string().min(1).max(base64UrlLength(MAX_SEALED_NOTE_BYTES)).regex(BASE64URL);

const NoteSeq = z.number().int().positive();

export const MAX_NOTE_ENTRIES = 512;

export const NoteEntry = z.object({ seq: NoteSeq, data: SealedNote });
export type NoteEntry = z.infer<typeof NoteEntry>;

export const NoteResponse = z.object({
  last: Count,
  entries: z.array(NoteEntry).max(MAX_NOTE_ENTRIES),
});
export type NoteResponse = z.infer<typeof NoteResponse>;

export const NoteWriteResponse = z.object({
  seq: NoteSeq,
  compact: z.boolean(),
});
export type NoteWriteResponse = z.infer<typeof NoteWriteResponse>;

export const ReportReason = z.enum(["malware", "illegal", "phishing", "copyright", "other"]);
export type ReportReason = z.infer<typeof ReportReason>;

export const ReportRequest = z.object({
  code: SessionCode,
  reason: ReportReason,
  details: z.string().max(4000).default(""),
  contact: z.string().max(320).default(""),
  accessToken: fixedBase64Url(ACCESS_TOKEN_BYTES).nullable().default(null),
});
export type ReportRequest = z.infer<typeof ReportRequest>;

export const PeerId = z.string().regex(new RegExp(`^[0-9a-f]{${PEER_ID_BYTES * 2}}$`));

export const SourceResponse = z.object({ uploader: z.boolean() });
export type SourceResponse = z.infer<typeof SourceResponse>;

const SealedSignal = z
  .string()
  .min(1)
  .max(base64UrlLength(MAX_SEALED_SIGNAL_BYTES))
  .regex(BASE64URL);

export const NoticeEvent = z.object({
  type: z.enum(["changed", "locked", "unlocked", "destroyed"]),
});
export type NoticeEvent = z.infer<typeof NoticeEvent>;

export const LanEvent = z.object({
  type: z.literal("lan"),
  self: PeerId.nullable(),
  peers: z.array(PeerId).max(64),
});
export type LanEvent = z.infer<typeof LanEvent>;

export const SignalEvent = z.object({
  type: z.literal("signal"),
  from: PeerId,
  data: SealedSignal,
});
export type SignalEvent = z.infer<typeof SignalEvent>;

export const NoteEvent = z.object({
  type: z.literal("note"),
  seq: NoteSeq,
  data: SealedNote.nullable(),
});
export type NoteEvent = z.infer<typeof NoteEvent>;

export const SessionEvent = z.union([NoticeEvent, LanEvent, SignalEvent, NoteEvent]);
export type SessionEvent = z.infer<typeof SessionEvent>;

export const StreamMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("lan"), on: z.boolean() }),
  z.object({ type: z.literal("signal"), to: PeerId, data: SealedSignal }),
]);
export type StreamMessage = z.infer<typeof StreamMessage>;

export const EVENTS_SUBPROTOCOL = "onesend.events.v1";
