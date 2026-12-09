import { database } from "../../modules/database";
import type {
  ActivatePassRequest,
  ActivatePassResponse,
  Limits,
  PassView,
} from "../../shared/contract";
import { ApiErrorCode, normalizePassKey } from "../../shared/contract";
import { fail } from "../../shared/error";
import { log } from "../../shared/log";
import { deviceTokenHash, newDeviceToken, passKeyHash } from "../../shared/util/pass-keys";
import { DAY_MS } from "../../shared/util/time";
import type { PassDeviceRow, PassRow } from "./pass.repository";
import { PassRepository } from "./pass.repository";

type PassState = "unpaid" | "active" | "expired";

export function passState(
  pass: { state: "unpaid" | "active"; expires_at: number | null },
  now: number,
): PassState {
  if (pass.state === "unpaid" || pass.expires_at === null) return "unpaid";
  if (now < pass.expires_at) return "active";
  return "expired";
}

export function sessionExpiry(
  now: number,
  ttlSeconds: number,
  passExpiresAt: number | null,
  maxSessionDays: number,
): number {
  const own = now + ttlSeconds * 1000;
  let wanted = own;
  if (passExpiresAt !== null) wanted = Math.max(own, passExpiresAt);
  return Math.min(wanted, now + maxSessionDays * DAY_MS);
}

export function passLimits(pass: { storage_bytes: number }): Limits {
  return { maxSessionBytes: pass.storage_bytes };
}

export function unsentBytes(file: { reserved_bytes: number; stored_bytes: number }): number {
  return Math.max(0, file.reserved_bytes - file.stored_bytes);
}

export function isWellFormedDeviceToken(token: string): boolean {
  return /^p1\.[A-Za-z0-9_-]{43}$/.test(token);
}

export class PassService {
  private readonly passes: PassRepository;

  constructor(env: Env) {
    this.passes = new PassRepository(database(env));
  }

  async activate(request: ActivatePassRequest): Promise<ActivatePassResponse> {
    const now = Date.now();
    const pass = await this.byKey(request.key);
    this.requireUsable(pass, now);
    const token = newDeviceToken();
    const id = crypto.randomUUID();
    const added = await this.passes.addDevice(
      { id, passId: pass.id, tokenHash: await deviceTokenHash(token), label: request.label, now },
      pass.max_devices,
    );
    if (!added) fail(ApiErrorCode.limitDevices);
    log.info("pass.device_added", { pass: pass.id, device: id });
    return { token, pass: await this.toView(pass, id, now) };
  }

  async view(token: string | null): Promise<PassView> {
    const now = Date.now();
    const { pass, device } = await this.byToken(token);
    await this.passes.touchDevice(device.id, now);
    return this.toView(pass, device.id, now);
  }

  async lookup(key: string): Promise<PassView> {
    const pass = await this.byKey(key);
    if (pass.state === "unpaid") fail(ApiErrorCode.passUnpaid);
    return this.toView(pass, null, Date.now());
  }

  async revoke(deviceId: string, key: string | null, token: string | null): Promise<void> {
    let pass: PassRow;
    if (key !== null) pass = await this.byKey(key);
    else pass = (await this.byToken(token)).pass;
    const revoked = await this.passes.revokeDevice(pass.id, deviceId, Date.now());
    if (!revoked) fail(ApiErrorCode.notFound);
    log.info("pass.device_revoked", { pass: pass.id, device: deviceId });
  }

  async forSession(token: string): Promise<PassRow> {
    const now = Date.now();
    const { pass, device } = await this.byToken(token);
    this.requireUsable(pass, now);
    await this.passes.touchDevice(device.id, now);
    return pass;
  }

  private async byKey(text: string): Promise<PassRow> {
    const key = normalizePassKey(text);
    if (!key) fail(ApiErrorCode.accessDenied);
    const pass = await this.passes.findByKeyHash(await passKeyHash(key));
    if (!pass) {
      log.warn("pass.key_unknown");
      fail(ApiErrorCode.accessDenied);
    }
    return pass;
  }

  private async byToken(token: string | null): Promise<{ pass: PassRow; device: PassDeviceRow }> {
    if (!token || !isWellFormedDeviceToken(token)) fail(ApiErrorCode.ticketInvalid);
    const device = await this.passes.findActiveDevice(await deviceTokenHash(token));
    if (!device) fail(ApiErrorCode.ticketInvalid);
    const pass = await this.passes.find(device.pass_id);
    if (!pass) fail(ApiErrorCode.ticketInvalid);
    return { pass, device };
  }

  private requireUsable(pass: PassRow, now: number): void {
    const state = passState(pass, now);
    if (state === "unpaid") fail(ApiErrorCode.passUnpaid);
    if (state === "expired") fail(ApiErrorCode.passExpired);
  }

  private async toView(
    pass: PassRow,
    currentDevice: string | null,
    now: number,
  ): Promise<PassView> {
    const devices = await this.passes.activeDevices(pass.id);
    let state: PassView["state"] = "expired";
    if (passState(pass, now) === "active") state = "active";
    return {
      planId: pass.plan_id,
      state,
      expiresAt: pass.expires_at ?? 0,
      limits: passLimits(pass),
      maxDevices: pass.max_devices,
      storage: { used: pass.used_bytes, max: pass.storage_bytes },
      devices: devices.map((device) => ({
        id: device.id,
        label: device.label,
        createdAt: device.created_at,
        lastSeenAt: device.last_seen_at,
        current: device.id === currentDevice,
      })),
    };
  }
}
