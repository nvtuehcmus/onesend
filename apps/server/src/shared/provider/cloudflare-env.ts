/**
 * The Worker bindings and variables the Cloudflare providers read. Structural:
 * the API Worker's generated `Env` satisfies it. Binding types are named here
 * and nowhere else, so swapping a vendor never touches feature code.
 */
export interface CloudflareEnv {
  /** R2 bucket holding sealed chunks, sealed metadata and key slots. */
  BLOBS: R2Bucket;
  RL_CREATE: RateLimit;
  RL_ACCESS: RateLimit;
  RL_REPORT: RateLimit;
  RL_READ: RateLimit;
  RL_LIVE: RateLimit;
  TURNSTILE_SITE_KEY: string;
  /** Secret. Absent when the bot check is not Turnstile. */
  TURNSTILE_SECRET_KEY?: string;
  /** Address of the page that runs the Turnstile widget, on an origin of its own (apps/check). */
  BOT_CHECK_PAGE: string;
}
