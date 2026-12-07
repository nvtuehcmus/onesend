import type { ActivatePassRequest, ActivatePassResponse, PassView } from "@onesend/shared/contract";
import { ApiErrorCode, normalizePassKey } from "@onesend/shared/contract";

import { fail } from "../shared/error";
import { log } from "../shared/log";
import { deviceTokenHash, newDeviceToken, passKeyHash } from "./util/pass-keys";
import { isWellFormedDeviceToken, passLimits, passState } from "./pass.policy";
import type { PassDeviceRow, PassRow } from "../repository/pass.repository";
import { PassRepository } from "../repository/pass.repository";
import { database } from "../shared/database";

/**
 * Plan keys: activating one on a device, showing it, signing devices out, and
 * resolving it when a session is created with it.
 *
 * A key is proved in one of two ways: by the key itself, which the buyer
 * keeps, or by the token of a device the key is active on.
 */
export class PassService {
  private readonly passes: PassRepository;

  constructor(env: Env) {
    this.passes = new PassRepository(database(env));
  }

  /** Makes the key active on the calling device, if the key has room for one more. */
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

  /** The key a device token belongs to, as that device sees it. */
  async view(token: string | null): Promise<PassView> {
    const now = Date.now();
    const { pass, device } = await this.byToken(token);
    await this.passes.touchDevice(device.id, now);
    return this.toView(pass, device.id, now);
  }

  /** The key behind a key, for a device it is not active on: to see where it is used. */
  async lookup(key: string): Promise<PassView> {
    const pass = await this.byKey(key);
    if (pass.state === "unpaid") fail(ApiErrorCode.passUnpaid);
    return this.toView(pass, null, Date.now());
  }

  /** Signs a device out of a key, proved by the key or by a device token of the same key. */
  async revoke(deviceId: string, key: string | null, token: string | null): Promise<void> {
    let pass: PassRow;
    if (key !== null) pass = await this.byKey(key);
    else pass = (await this.byToken(token)).pass;
    const revoked = await this.passes.revokeDevice(pass.id, deviceId, Date.now());
    if (!revoked) fail(ApiErrorCode.notFound);
    log.info("pass.device_revoked", { pass: pass.id, device: deviceId });
  }

  /** The key a new session is created with. Refuses one that is not paid or has run out. */
  async forSession(token: string): Promise<PassRow> {
    const now = Date.now();
    const { pass, device } = await this.byToken(token);
    this.requireUsable(pass, now);
    await this.passes.touchDevice(device.id, now);
    return pass;
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async byKey(text: string): Promise<PassRow> {
    const key = normalizePassKey(text);
    if (!key) fail(ApiErrorCode.accessDenied);
    const pass = await this.passes.findByKeyHash(await passKeyHash(key));
    if (!pass) fail(ApiErrorCode.accessDenied);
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
