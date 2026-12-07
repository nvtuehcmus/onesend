import type { BotCheck } from "./contract";

import type { ProviderEnv } from "../wiring";
import { wireBotCheck } from "../wiring";

export type { BotCheck } from "./contract";

export function createBotCheck(env: ProviderEnv): BotCheck {
  return wireBotCheck(env);
}
