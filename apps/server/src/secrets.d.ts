/**
 * Secrets are set with `wrangler secret put` (or .dev.vars locally). They are
 * not part of wrangler.jsonc, so `wrangler types` does not always see them;
 * this file declares them once for every environment.
 */
interface Secrets {
  /** Signs upload grants, device tickets and clearance cookies. */
  SIGNING_KEY: string;
  /** Keys the one-way hash applied to client addresses before they are stored. */
  IP_HASH_KEY: string;
  /** Turnstile secret. Empty unless BOT_CHECK is "turnstile". */
  TURNSTILE_SECRET_KEY: string;
  /**
   * The account buyers transfer to, and its holder's name. Empty unless
   * PAYMENT is "sepay". Secrets so that they are not published with the code;
   * every buyer is shown them.
   */
  SEPAY_ACCOUNT_NUMBER: string;
  SEPAY_ACCOUNT_NAME: string;
  /** The key SePay signs its notices with. Empty unless PAYMENT is "sepay". */
  SEPAY_WEBHOOK_SECRET: string;
  /**
   * The StepX callback key by which the chat hears of payments made in it: its
   * address and its secret. Empty, the chat hears of none.
   */
  STEPX_CALLBACK_URL: string;
  STEPX_CALLBACK_SECRET: string;
}

// `wrangler types` declares the bindings twice, as `Env` and as `Cloudflare.Env`.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type -- merges into the generated interface
interface Env extends Secrets {}

declare namespace Cloudflare {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- merges into the generated interface
  interface Env extends Secrets {}
}
