import { createBotCheck } from "../../modules/bot-check";
import { database } from "../../modules/database";
import { createPayment } from "../../modules/payment";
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
} from "../../shared/contract";
import { ApiErrorCode, GIB, slotFromWire } from "../../shared/contract";
import { fail, failRetryAfter } from "../../shared/error";
import { log } from "../../shared/log";
import {
  assertAcceptableKdf,
  DEFAULT_ARGON2ID_COST,
  deriveOpenKek,
  randomBytes,
  randomSessionCode,
  toBase64Url,
  toHex,
  unwrapSessionKey,
} from "../../shared/protocol";
import type { Plan, Settings } from "../../shared/repository/config.repository";
import { ConfigRepository } from "../../shared/repository/config.repository";
import { decoyKind, decoySalt, isTicketFor } from "../../shared/token";
import { DAY_MS, HOUR_MS } from "../../shared/util/time";
import type { PassRow } from "../pass/pass.repository";
import { passLimits, PassService, sessionExpiry } from "../pass/pass.service";
import { SponsorService } from "../sponsor/sponsor.service";
import type { SessionObject } from "./session.object";
import { EntryMisses, SessionDirectory, SessionStarts } from "./session.repository";
import { refuse } from "./session.types";

const CODE_ATTEMPTS = 8;

const CONSENT_COUNTRIES: ReadonlySet<string> = new Set(
  [
    "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK",
    "AX GF GP MF MQ RE YT",
    "IS LI NO",
    "GB GI GG JE IM",
    "CH",
  ].flatMap((codes) => codes.split(" ")),
);

export function consentRequired(country: string | null | undefined): boolean {
  if (!country || !/^[A-Z]{2}$/.test(country)) return true;
  if (country === "XX") return true;
  return CONSENT_COUNTRIES.has(country);
}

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
        burnAfterDownloads: request.burnAfterDownloads,
        membersEdit: request.membersEdit ?? false,
      });
      if (created.ok) {
        await this.starts.record(ipHash, now);
        log.info("session.created", {
          uid,
          plan: plan.id,
          pass: pass?.id ?? null,
          kind: request.slot.kind,
        });
        return { code, ticket: created.ticket, expiresAt, limits, planId: plan.id };
      }
      await this.directory.forget(uid);
    }
    fail(ApiErrorCode.unavailable);
  }

  async accessInfo(code: string): Promise<AccessInfoResponse> {
    const known = await this.directory.findLive(code);
    let info: AccessInfoResponse | null = null;
    if (known) info = await this.object(code).accessInfo();
    if (info) return info;
    const kind = await decoyKind(this.env.SIGNING_KEY, code);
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
    let joined: Awaited<ReturnType<SessionObject["join"]>> = refuse(ApiErrorCode.accessDenied);
    if (known) joined = await this.object(code).join(request.accessToken ?? null, held);
    if (!joined.ok && joined.error === ApiErrorCode.accessDenied) {
      await this.countMiss(ipHash, now, settings);
    }
    await this.refuseBlockedNetwork(ipHash, Date.now(), settings);
    if (!joined.ok) fail(joined.error);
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
    let reopens = now + HOUR_MS;
    const oldest = await this.misses.missAt(ipHash, hourAgo, over);
    if (oldest !== null) reopens = oldest + HOUR_MS;
    failRetryAfter(ApiErrorCode.entryBlocked, reopens - now);
  }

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

  async update(code: string, ticket: string, request: UpdateSessionRequest): Promise<void> {
    const result = await this.object(code).setMembersEdit(ticket, request.membersEdit);
    if (!result.ok) fail(result.error);
  }

  async slot(code: string, ticket: string): Promise<SlotResponse> {
    const result = await this.object(code).readSlot(ticket);
    if (!result.ok) fail(result.error);
    return result.slot;
  }

  async replaceSlot(code: string, ticket: string, request: ReplaceSlotRequest): Promise<void> {
    await checkSlot(request.slot);
    const result = await this.object(code).replaceSlot(ticket, request.slot);
    if (!result.ok) fail(result.error);
  }

  async destroy(code: string, ticket: string): Promise<void> {
    const result = await this.object(code).destroy(ticket);
    if (!result.ok) fail(result.error);
  }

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
