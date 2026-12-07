/**
 * The chat that the puppy in the corner opens, as far as the server speaks to
 * it: what is paid for in a conversation is told to that conversation. The
 * words it then says to the visitor are the chat's own.
 */
export interface Chat {
  /** Tells a conversation its news. Throws when the chat did not take it. */
  tell(news: ChatNews): Promise<void>;
}

export interface ChatNews {
  /** Names the news: told again under the same name, it is said once. */
  id: string;
  /** The conversation, by the code it gave the visitor. */
  ref: string;
  event: ChatEvent;
  /** What there is to say about it. Money is written out, as a visitor reads it. */
  data: Record<string, string | number>;
}

export type ChatEvent =
  /** An order is paid, and its key works. */
  | "payment.succeeded"
  /** Money came for an order, but not the order's amount: it pays nothing. */
  | "payment.mismatch"
  /** A gift arrived. */
  | "donation.received";
