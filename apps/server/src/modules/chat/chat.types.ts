export interface ChatNews {
  id: string;
  ref: string;
  event: ChatEvent;
  data: Record<string, string | number>;
}

export type ChatEvent = "payment.succeeded" | "payment.mismatch" | "donation.received";
