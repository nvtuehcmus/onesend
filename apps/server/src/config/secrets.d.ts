interface Secrets {
  SIGNING_KEY: string;
  IP_HASH_KEY: string;
  TURNSTILE_SECRET_KEY: string;
  SEPAY_ACCOUNT_NUMBER: string;
  SEPAY_ACCOUNT_NAME: string;
  SEPAY_WEBHOOK_SECRET: string;
  STEPX_CALLBACK_URL: string;
  STEPX_CALLBACK_SECRET: string;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface Env extends Secrets {}

declare namespace Cloudflare {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface Env extends Secrets {}
}
