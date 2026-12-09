import { plugins } from "../../bootstrap/plugins";
import type { Chat } from "./ports/chat.port";

export function createChat(env: Env): Chat | null {
  return plugins.chat(env);
}
