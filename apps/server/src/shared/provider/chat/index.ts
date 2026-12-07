import type { Chat } from "./contract";

import type { ProviderEnv } from "../wiring";
import { wireChat } from "../wiring";

export type { Chat, ChatNews } from "./contract";

/** The chat, or null when it is told nothing. */
export function createChat(env: ProviderEnv): Chat | null {
  return wireChat(env);
}
