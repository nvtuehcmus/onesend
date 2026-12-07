/*
 * A pay link: what Cún Nâu gives a visitor in the chat to pay by.
 *
 *   https://onesend.click/pay#plus=SX7K2M9QH4   the paid plan
 *   https://onesend.click/pay#gift=SX7K2M9QH4   a meal for Cún Nâu
 *
 * It leads to the app's pay page (features/pay), which the chat shows under
 * the message with the link. Behind the = is the code StepX gives the
 * conversation, by which Cún Nâu learns there that the money has come; no
 * server sees what is behind the #.
 */

/** Where the pay page is. */
export const PAY_PATH = "/pay";

export interface PayLink {
  what: "plus" | "gift";
  /** The conversation's code as the link has it: anybody can have written it. */
  chat: string;
}

/** Reads what a pay link has behind its #; null for anything else. */
export function readPayLink(hash: string): PayLink | null {
  const [what, chat = ""] = hash.slice(1).split("=");
  if (what !== "plus" && what !== "gift") return null;
  return { what, chat };
}
