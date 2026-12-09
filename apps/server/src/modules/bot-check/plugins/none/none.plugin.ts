import type { BotCheckPlugin } from "../../ports/bot-check-plugin.port";

export const noBotCheckPlugin: BotCheckPlugin = () => ({
  provider: "none",
  siteKey: null,
  page: null,
  verify: () => Promise.resolve(true),
});
