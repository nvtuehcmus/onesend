export const CHAT_OPEN = "onesend-chat-open";

export const CHAT_OPENED = "onesend-chat-opened";

export const CHAT_CLOSED = "onesend-chat-closed";

export const PAY_PATH = "/pay";

export interface PayLink {
  what: "plus" | "gift";
  chat: string;
}

export function readPayLink(hash: string): PayLink | null {
  const [what, chat = ""] = hash.slice(1).split("=");
  if (what !== "plus" && what !== "gift") return null;
  return { what, chat };
}
