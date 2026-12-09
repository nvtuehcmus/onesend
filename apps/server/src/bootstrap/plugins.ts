import { cloudflareBotCheckPlugin } from "../modules/bot-check/plugins/cloudflare";
import { noBotCheckPlugin } from "../modules/bot-check/plugins/none";
import { stepxChatPlugin } from "../modules/chat/plugins/stepx";
import { cloudflareDatabasePlugin } from "../modules/database/plugins/cloudflare";
import { sepayPaymentPlugin } from "../modules/payment/plugins/sepay";
import { simulatedPaymentPlugin } from "../modules/payment/plugins/simulated";
import { cloudflareQueuePlugin } from "../modules/queue/plugins/cloudflare";
import { cloudflareRateLimitPlugin } from "../modules/rate-limit/plugins/cloudflare";
import { noRateLimitPlugin } from "../modules/rate-limit/plugins/none";
import { cloudflareStoragePlugin } from "../modules/storage/plugins/cloudflare";

export const plugins = {
  storage: cloudflareStoragePlugin,
  queue: cloudflareQueuePlugin,
  database: cloudflareDatabasePlugin,
  chat: stepxChatPlugin,

  botCheck: { turnstile: cloudflareBotCheckPlugin, none: noBotCheckPlugin },
  rateLimit: { cloudflare: cloudflareRateLimitPlugin, none: noRateLimitPlugin },
  payment: { sepay: sepayPaymentPlugin, simulated: simulatedPaymentPlugin, none: () => null },
};
