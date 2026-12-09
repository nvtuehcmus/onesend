import type { Chat } from "./chat.port";

export type ChatPlugin = (env: Env) => Chat | null;
