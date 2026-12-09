import type { ChatNews } from "../chat.types";

export interface Chat {
  tell(news: ChatNews): Promise<void>;
}
