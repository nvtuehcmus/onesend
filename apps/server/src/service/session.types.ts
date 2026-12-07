import type { PurgeReason } from "../repository/session.store";
import type { ApiErrorCode, KeySlotWire, Limits } from "@onesend/shared/contract";

import type { SessionRules } from "./session.policy";

/** What a session object answers when it will not do what was asked. */
export interface Refusal {
  ok: false;
  error: ApiErrorCode;
}

/** Result of a session object method: the data on success, or the refusal. */
export type Outcome<T = object> = ({ ok: true } & T) | Refusal;

export function refuse(error: ApiErrorCode): Refusal {
  return { ok: false, error };
}

export interface CreateInput {
  uid: string;
  code: string;
  slot: KeySlotWire;
  planId: string;
  /** The key the session was created with. Its files count against the key's space. */
  passId: string | null;
  limits: Limits;
  rules: SessionRules;
  expiresAt: number;
  burnAfterDownloads: number | null;
  /** Whether devices other than the owner may add and delete files and edit the Text. */
  membersEdit: boolean;
}

/** What the Worker signs into an upload grant. */
export interface UploadClaims {
  code: string;
  uid: string;
  fileId: string;
  chunks: number;
  maxBytes: number;
  grantTtlSeconds: number;
}

/** What a session object tells the purge queue's consumer about a session id. */
export type SweepStatus =
  /** This object holds no session with that id. */
  | { status: "unknown" }
  /** The session is still running; the directory's expiry was out of date. */
  | { status: "live"; expiresAt: number }
  /**
   * The session has ended and its deletion is the caller's. The final
   * listing may run from `settleAt`, when every upload grant issued before
   * the end has expired.
   */
  | { status: "purging"; settleAt: number; reason: PurgeReason; startedAt: number };
