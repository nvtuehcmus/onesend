/**
 * The one place that maps a contract to the vendor behind it. Each module
 * (blob-store, bot-check, chat, payment, rate-limit) holds its contract, its entry
 * (index.ts) and one file per vendor. To change a vendor, add its file to the
 * module and change the entry here; the rest of the server imports the
 * module's index.ts and does not change.
 */
import { r2BlobStore } from "./blob-store/cloudflare";
import type { BlobStore } from "./blob-store/contract";
import { turnstileBotCheck } from "./bot-check/cloudflare";
import type { BotCheck } from "./bot-check/contract";
import { noBotCheck } from "./bot-check/local";
import type { Chat } from "./chat/contract";
import { stepxChat } from "./chat/stepx";
import type { CloudflareEnv } from "./cloudflare-env";
import type { PaymentProvider } from "./payment/contract";
import { simulatedPayment } from "./payment/local";
import { sepayPayment } from "./payment/sepay";
import { cloudflareRateLimiter } from "./rate-limit/cloudflare";
import type { RateLimiter, RateLimitName } from "./rate-limit/contract";
import { unlimitedRateLimiter } from "./rate-limit/local";

/** What the providers need from the Worker's environment, plus the two selectors below. */
export interface ProviderEnv extends CloudflareEnv {
  /** Which bot check to use: `turnstile` or `none`. */
  BOT_CHECK: string;
  /** Which rate limiter to use: `cloudflare` or `none`. */
  RATE_LIMIT: string;
  /** How paid plans are paid for: `sepay`, `simulated` or `none`. */
  PAYMENT: string;
  /** With PAYMENT `sepay`: the account orders are paid to, as buyers see it and as the QR code names it. */
  SEPAY_BANK_BIN?: string;
  SEPAY_BANK_NAME?: string;
  SEPAY_ACCOUNT_NUMBER?: string;
  SEPAY_ACCOUNT_NAME?: string;
  /** Secret. With PAYMENT `sepay`: the key SePay signs its notices with. */
  SEPAY_WEBHOOK_SECRET?: string;
  /** Secrets. The address and the secret of the callback key the chat is told through. */
  STEPX_CALLBACK_URL?: string;
  STEPX_CALLBACK_SECRET?: string;
}

export class UnknownProviderError extends Error {
  constructor(contract: string, name: string) {
    super(`no ${contract} provider is wired under the name "${name}"`);
    this.name = "UnknownProviderError";
  }
}

/** The blob store needs only its bucket, so the jobs Worker can open it too. */
export type BlobStoreEnv = Pick<CloudflareEnv, "BLOBS">;

export function wireBlobStore(env: BlobStoreEnv): BlobStore {
  return r2BlobStore(env.BLOBS);
}

const RATE_LIMIT_BINDING = {
  create: "RL_CREATE",
  access: "RL_ACCESS",
  report: "RL_REPORT",
  read: "RL_READ",
  live: "RL_LIVE",
} as const satisfies Record<RateLimitName, keyof CloudflareEnv>;

export function wireRateLimiter(env: ProviderEnv, name: RateLimitName): RateLimiter {
  switch (env.RATE_LIMIT) {
    case "cloudflare":
      return cloudflareRateLimiter(env[RATE_LIMIT_BINDING[name]]);
    case "none":
      return unlimitedRateLimiter();
    default:
      throw new UnknownProviderError("rate-limit", env.RATE_LIMIT);
  }
}

export function wireBotCheck(env: ProviderEnv): BotCheck {
  switch (env.BOT_CHECK) {
    case "turnstile":
      if (!env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY || !env.BOT_CHECK_PAGE) {
        throw new Error(
          "the Turnstile bot check needs TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY and BOT_CHECK_PAGE",
        );
      }
      return turnstileBotCheck({
        siteKey: env.TURNSTILE_SITE_KEY,
        secretKey: env.TURNSTILE_SECRET_KEY,
        page: env.BOT_CHECK_PAGE,
      });
    case "none":
      return noBotCheck();
    default:
      throw new UnknownProviderError("bot-check", env.BOT_CHECK);
  }
}

/** The payment provider, or null when this instance sells nothing. */
export function wirePayment(env: ProviderEnv): PaymentProvider | null {
  switch (env.PAYMENT) {
    case "sepay":
      if (
        !env.SEPAY_BANK_BIN ||
        !env.SEPAY_BANK_NAME ||
        !env.SEPAY_ACCOUNT_NUMBER ||
        !env.SEPAY_ACCOUNT_NAME ||
        !env.SEPAY_WEBHOOK_SECRET
      ) {
        throw new Error(
          "SePay payment needs SEPAY_BANK_BIN, SEPAY_BANK_NAME, SEPAY_ACCOUNT_NUMBER, SEPAY_ACCOUNT_NAME and SEPAY_WEBHOOK_SECRET",
        );
      }
      return sepayPayment({
        bankBin: env.SEPAY_BANK_BIN,
        bankName: env.SEPAY_BANK_NAME,
        accountNumber: env.SEPAY_ACCOUNT_NUMBER,
        accountName: env.SEPAY_ACCOUNT_NAME,
        webhookSecret: env.SEPAY_WEBHOOK_SECRET,
      });
    case "simulated":
      return simulatedPayment();
    case "none":
      return null;
    default:
      throw new UnknownProviderError("payment", env.PAYMENT);
  }
}

/** The chat that is told of payments, or null when no callback is set up. */
export function wireChat(env: ProviderEnv): Chat | null {
  if (!env.STEPX_CALLBACK_URL || !env.STEPX_CALLBACK_SECRET) return null;
  return stepxChat({ url: env.STEPX_CALLBACK_URL, secret: env.STEPX_CALLBACK_SECRET });
}
