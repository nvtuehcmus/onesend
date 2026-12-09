import { plugins } from "../../bootstrap/plugins";
import { pluginNamed } from "../../config/plugin-named";
import type { BotCheckPlugin } from "./ports/bot-check-plugin.port";
import type { BotCheck } from "./ports/bot-check.port";

export function createBotCheck(env: Env): BotCheck {
  const plugin = pluginNamed<BotCheckPlugin>(env.BOT_CHECK, plugins.botCheck);
  return plugin(env);
}
