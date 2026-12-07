import { createBotCheck } from "../shared/provider/bot-check";
import { createPayment } from "../shared/provider/payment";
import type {
  AccessInfoResponse,
  ConfigResponse,
  CreateSessionRequest,
  CreateSessionResponse,
  JoinRequest,
  JoinResponse,
  KeySlotWire,
  ReplaceSlotRequest,
  SessionView,
  SlotResponse,
  UpdateSessionRequest,
  UpgradeInfo,
} from "@onesend/shared/contract";
import { ApiErrorCode, GIB, slotFromWire } from "@onesend/shared/contract";
import {
  assertAcceptableKdf,
  DEFAULT_ARGON2ID_COST,
  deriveOpenKek,
  randomBytes,
  randomSessionCode,
  toBase64Url,
  toHex,
  unwrapSessionKey,
} from "@onesend/shared/protocol";

import { fail, failRetryAfter } from "../shared/error";
import { log } from "../shared/log";
import { decoyKind, decoySalt, isTicketFor } from "../shared/token";
import type { Plan, Settings } from "../repository/config.repository";
import { ConfigRepository } from "../repository/config.repository";
import { consentRequired } from "./consent.policy";
import { passLimits, sessionExpiry } from "./pass.policy";
import type { PassRow } from "../repository/pass.repository";
import { PassService } from "./pass.service";
import type { SessionObject } from "./session.object";
import { SponsorService } from "./sponsor.service";
import { EntryMisses, SessionDirectory, SessionStarts } from "../repository/session.repository";
import { database } from "../shared/database";
import { DAY_MS, HOUR_MS } from "../shared/util/time";

/** Codes tried before giving up. With 90 million codes a collision is rare; several in a row never happen by chance. */
const CODE_ATTEMPTS = 8;

/**
 * Refuses a slot no device could use: key-derivation parameters a client would
 * reject, or an open slot whose secret does not unwrap its key.
 */
async function checkSlot(wire: KeySlotWire): Promise<void> {
  try {
    const slot = slotFromWire(wire);
    if (slot.kind === "password") assertAcceptableKdf(slot.kdf);
    if (slot.kind === "open") {
      const raw = await unwrapSessionKey(await deriveOpenKek(slot.secret), slot.wrappedKey, "open");
      raw.fill(0);
    }
  } catch {
    fail(ApiErrorCode.badRequest);
  }
}

/** Worker-side half of a session: allocates codes, keeps the directory, talks to the session object. */
export class SessionService {
  private readonly directory: SessionDirectory;
  private readonly config: ConfigRepository;
  private readonly misses: EntryMisses;
  private readonly starts: SessionStarts;

  constructor(private readonly env: Env) {
    this.directory = new SessionDirectory(database(env));
    this.config = new ConfigRepository(database(env));
    this.misses = new EntryMisses(database(env));
    this.starts = new SessionStarts(database(env));
  }

  private object(code: string) {
    return this.env.SESSIONS.getByName(code);
  }

  private async defaultPlan(settings: Settings): Promise<Plan> {
    const plan = await this.config.plan(settings.defaultPlan);
    if (!plan) throw new Error(`the default plan "${settings.defaultPlan}" does not exist`);
    return plan;
  }

  /**
   * What every page may know about this instance. `country` is the visitor's,
   * as Cloudflare gives it, or null: it decides only `consentRequired`, and is
   * not kept.
   */
  async publicConfig(country: string | null): Promise<ConfigResponse> {
    const botCheck = createBotCheck(this.env);
    const settings = await this.config.settings();
    const [plan, upgrade, sponsorship] = await Promise.all([
      this.defaultPlan(settings),
      this.upgradeInfo(settings),
      new SponsorService(this.env).sponsorship(),
    ]);
    return {
      botCheck: { provider: botCheck.provider, siteKey: botCheck.siteKey, page: botCheck.page },
      limits: plan.limits,
      ttlSeconds: plan.ttlSeconds,
      freeDaily: {
        totalBytes: settings.maxFreeUploadBytesPerDay,
        networkBytes: settings.maxFreeUploadBytesPerNetworkPerDay,
      },
      upgrade,
      sponsorship,
      consentRequired: consentRequired(country),
    };
  }

  /**
   * The paid plan as it is sold: the days and the space a buyer may choose
   * between, and how the price follows the choice. Null when no plan is sold.
   */
  private async upgradeInfo(settings: Settings): Promise<UpgradeInfo | null> {
    const plan = await this.config.plan(settings.paidPlan);
    if (!plan?.pass) return null;
    return {
      planId: plan.id,
      payment: createPayment(this.env)?.kind ?? "none",
      passDevices: plan.pass.devices,
      days: settings.plusDays,
      storageSteps: settings.plusStorageGib.map((gib) => gib * GIB),
      price: settings.plusPrice,
    };
  }

  /**
   * Creates a session. With the device token of a plan key, the session gets
   * the key's plan, lives as long as the key (at least the plan's lifetime,
   * within the longest a session may live), may hold all of the key's space,
   * and its files count against that space.
   */
  async create(
    request: CreateSessionRequest,
    ipHash: string,
    passToken: string | null,
  ): Promise<CreateSessionResponse> {
    await checkSlot(request.slot);

    const settings = await this.config.settings();
    let pass: PassRow | null = null;
    if (passToken) pass = await new PassService(this.env).forSession(passToken);
    const planId = pass?.plan_id ?? settings.defaultPlan;
    const plan = await this.config.plan(planId);
    if (!plan) throw new Error(`the plan "${planId}" does not exist`);
    let limits = plan.limits;
    if (pass) limits = passLimits(pass);

    const now = Date.now();
    const recent = await this.starts.countSince(ipHash, now - DAY_MS);
    if (recent >= settings.maxSessionsPerIpPerDay) fail(ApiErrorCode.limitSessionsDaily);

    const expiresAt = sessionExpiry(
      now,
      plan.ttlSeconds,
      pass?.expires_at ?? null,
      settings.maxSessionDays,
    );
    for (let attempt = 0; attempt < CODE_ATTEMPTS; attempt++) {
      const code = randomSessionCode();
      const uid = toHex(randomBytes(16));
      // The directory row comes first: from here on the sweeps know the
      // session, so nothing it stores can be mistaken for an orphan.
      const claimed = await this.directory.insert({
        uid,
        code,
        planId: plan.id,
        passId: pass?.id ?? null,
        createdAt: now,
        expiresAt,
        creatorIpHash: ipHash,
      });
      if (!claimed) continue;

      const created = await this.object(code).create({
        uid,
        code,
        slot: request.slot,
        planId: plan.id,
        passId: pass?.id ?? null,
        limits,
        rules: {
          lockoutSteps: settings.lockoutSteps,
          lockoutHardFailures: settings.lockoutHardFailures,
          grantTtlSeconds: settings.grantTtlSeconds,
          purgeSettleSeconds: settings.purgeSettleSeconds,
        },
        expiresAt,
        // Downloads have no limit but this one, so any count can be reached.
        burnAfterDownloads: request.burnAfterDownloads,
        // Unless the creator chose otherwise, the others only download and read.
        membersEdit: request.membersEdit ?? false,
      });
      if (created.ok) {
        // Counted however soon the session ends, so ending sessions does not
        // let a network create more of them in a day.
        await this.starts.record(ipHash, now);
        log.info("session.created", {
          uid,
          plan: plan.id,
          pass: pass?.id ?? null,
          kind: request.slot.kind,
        });
        return { code, ticket: created.ticket, expiresAt, limits, planId: plan.id };
      }
      // The object behind this code is still deleting an earlier session.
      await this.directory.forget(uid);
    }
    fail(ApiErrorCode.unavailable);
  }

  /**
   * How to enter the session behind a code. A code without a session gets a
   * stable, made-up answer shaped like a real one, of any of the three kinds,
   * so asking does not reveal which codes are in use (see `decoyKind`). A
   * session is only told apart by entering it, which `join` counts.
   */
  async accessInfo(code: string): Promise<AccessInfoResponse> {
    const known = await this.directory.findLive(code);
    let info: AccessInfoResponse | null = null;
    if (known) info = await this.object(code).accessInfo();
    if (info) return info;
    const kind = await decoyKind(this.env.SIGNING_KEY, code);
    // Open and link answers carry nothing but their kind.
    if (kind !== "password") return { kind };
    return {
      kind: "password",
      kdf: {
        algorithm: "argon2id",
        ...DEFAULT_ARGON2ID_COST,
        salt: toBase64Url(await decoySalt(this.env.SIGNING_KEY, code)),
      },
    };
  }

  /**
   * Lets a device in. An open session needs nothing but its code; the others
   * need the access token of their password or link.
   *
   * A session without a password opens for whoever names its code, so codes
   * must not be guessable at speed: each failure (no session behind the code,
   * or a wrong secret) counts against the caller's network. A network over
   * its hourly allowance, or blocked after a burst of failures, is refused
   * before anything is looked up.
   *
   * `heldTicket` is the ticket the device already holds, if it sent one: a
   * device that has been in comes back as itself, also when a new password put
   * it out. Any other ticket changes nothing.
   */
  async join(
    code: string,
    request: JoinRequest,
    ipHash: string,
    heldTicket: string | null,
  ): Promise<JoinResponse> {
    const now = Date.now();
    const settings = await this.config.settings();
    await this.refuseBlockedNetwork(ipHash, now, settings);

    let held: string | null = null;
    if (heldTicket && (await isTicketFor(this.env.SIGNING_KEY, code, heldTicket))) {
      held = heldTicket;
    }
    const known = await this.directory.findLive(code);
    let joined: Awaited<ReturnType<SessionObject["join"]>> | null = null;
    if (known) joined = await this.object(code).join(request.accessToken ?? null, held);
    if (!joined?.ok) {
      const error = joined?.error ?? ApiErrorCode.accessDenied;
      if (error === ApiErrorCode.accessDenied) await this.countMiss(ipHash, now, settings);
      fail(error);
    }
    const openOnly: Pick<JoinResponse, "secret"> = {};
    if (joined.secret !== null) openOnly.secret = joined.secret;
    return {
      kind: joined.kind,
      wrappedKey: joined.wrappedKey,
      ...openOnly,
      ticket: joined.ticket,
      expiresAt: joined.expiresAt,
    };
  }

  /**
   * Refuses a network that failed to enter too often: one blocked after a
   * burst of failures, or one over its hourly allowance. The answer says how
   * long it must wait. Nothing is looked up for it and nothing is counted, so
   * trying again while refused does not lengthen the wait.
   */
  private async refuseBlockedNetwork(
    ipHash: string,
    now: number,
    settings: Settings,
  ): Promise<void> {
    const hourAgo = now - HOUR_MS;
    const standing = await this.misses.standing(ipHash, now, hourAgo);
    if (standing.blockedUntil !== null) {
      failRetryAfter(ApiErrorCode.entryBlocked, standing.blockedUntil - now);
    }
    const over = standing.misses - settings.maxEntryMissesPerIpPerHour;
    if (over < 0) return;
    // The count drops below the allowance when the failure at `over` (0 is the
    // oldest of the last hour) is an hour old.
    let reopens = now + HOUR_MS;
    const oldest = await this.misses.missAt(ipHash, hourAgo, over);
    if (oldest !== null) reopens = oldest + HOUR_MS;
    failRetryAfter(ApiErrorCode.entryBlocked, reopens - now);
  }

  /** Counts a failed entry against the network. A burst of them blocks it for a while. */
  private async countMiss(ipHash: string, now: number, settings: Settings): Promise<void> {
    await this.misses.record(ipHash, now);
    const burst = await this.misses.countSince(ipHash, now - settings.entryBurstSeconds * 1000);
    if (burst < settings.entryBurstMisses) return;
    await this.misses.block(ipHash, now + settings.entryBlockSeconds * 1000);
    log.warn("entry.blocked", { misses: burst, seconds: settings.entryBlockSeconds });
  }

  async view(code: string, ticket: string): Promise<SessionView> {
    const result = await this.object(code).view(ticket);
    if (!result.ok) fail(result.error);
    return result.view;
  }

  async lock(code: string, ticket: string): Promise<void> {
    const result = await this.object(code).lock(ticket);
    if (!result.ok) fail(result.error);
  }

  async unlock(code: string, ticket: string): Promise<void> {
    const result = await this.object(code).unlock(ticket);
    if (!result.ok) fail(result.error);
  }

  /** Owner: changes what may be changed while the session runs. */
  async update(code: string, ticket: string, request: UpdateSessionRequest): Promise<void> {
    const result = await this.object(code).setMembersEdit(ticket, request.membersEdit);
    if (!result.ok) fail(result.error);
  }

  /** Owner: the session's key slot. */
  async slot(code: string, ticket: string): Promise<SlotResponse> {
    const result = await this.object(code).readSlot(ticket);
    if (!result.ok) fail(result.error);
    return result.slot;
  }

  /** Owner: sets, changes or removes the session's password. */
  async replaceSlot(code: string, ticket: string, request: ReplaceSlotRequest): Promise<void> {
    await checkSlot(request.slot);
    const result = await this.object(code).replaceSlot(ticket, request.slot);
    if (!result.ok) fail(result.error);
  }

  async destroy(code: string, ticket: string): Promise<void> {
    const result = await this.object(code).destroy(ticket);
    if (!result.ok) fail(result.error);
  }

  /**
   * Hands a WebSocket upgrade to the session object. Browsers cannot set
   * headers on a WebSocket, so the ticket travels as the second subprotocol;
   * its signature is checked here, before the object is woken.
   */
  async events(code: string, request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response(null, { status: 426 });
    }
    const ticket = (request.headers.get("sec-websocket-protocol") ?? "").split(",")[1]?.trim();
    if (!ticket || !(await isTicketFor(this.env.SIGNING_KEY, code, ticket))) {
      fail(ApiErrorCode.ticketInvalid);
    }
    return this.object(code).fetch(request);
  }
}
