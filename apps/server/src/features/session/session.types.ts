import type { ApiErrorCode, KeySlotWire, Limits } from "../../shared/contract";
import type { SessionRules } from "./session.rules";
import type { PurgeReason } from "./session.store";

export interface Refusal {
  ok: false;
  error: ApiErrorCode;
}

export type Outcome<T = object> = ({ ok: true } & T) | Refusal;

export function refuse(error: ApiErrorCode): Refusal {
  return { ok: false, error };
}

export interface CreateInput {
  uid: string;
  code: string;
  slot: KeySlotWire;
  planId: string;
  passId: string | null;
  limits: Limits;
  rules: SessionRules;
  expiresAt: number;
  burnAfterDownloads: number | null;
  membersEdit: boolean;
}

export interface UploadClaims {
  code: string;
  uid: string;
  fileId: string;
  chunks: number;
  maxBytes: number;
  lastBytes: number;
  grantTtlSeconds: number;
}

export type SweepStatus =
  | { status: "unknown" }
  | { status: "live"; expiresAt: number }
  | { status: "purging"; settleAt: number; reason: PurgeReason; startedAt: number };
