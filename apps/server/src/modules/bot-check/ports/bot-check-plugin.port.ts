import type { BotCheck } from "./bot-check.port";

export type BotCheckPlugin = (env: Env) => BotCheck;
