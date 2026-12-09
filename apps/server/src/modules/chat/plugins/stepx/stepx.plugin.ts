import type { ChatPlugin } from "../../ports/chat-plugin.port";
import { stepxChat } from "./callback.adapter";

export const stepxChatPlugin: ChatPlugin = (env) => {
  if (!env.STEPX_CALLBACK_URL || !env.STEPX_CALLBACK_SECRET) return null;
  return stepxChat({ url: env.STEPX_CALLBACK_URL, secret: env.STEPX_CALLBACK_SECRET });
};
