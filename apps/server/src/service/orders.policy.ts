import { GIB, PASS_KEY_ALPHABET } from "@onesend/shared/contract";

/** What a buyer chose: whole days, and space in sealed bytes. */
export interface PlusChoice {
  days: number;
  storageBytes: number;
}

/** What is on sale: the range of days, and the amounts of space in GiB. */
export interface PlusRange {
  plusDays: { min: number; max: number };
  plusStorageGib: readonly number[];
}

/** Whether the days and the space asked for are among those on sale. */
export function isOffered(choice: PlusChoice, range: PlusRange): boolean {
  const { min, max } = range.plusDays;
  if (!Number.isInteger(choice.days) || choice.days < min || choice.days > max) return false;
  return range.plusStorageGib.some((gib) => gib * GIB === choice.storageBytes);
}

/** A readable name for what an order buys, kept in its row: `plus-7d-500gib`. */
export function choiceLabel(planId: string, choice: PlusChoice): string {
  return `${planId}-${choice.days}d-${Math.round(choice.storageBytes / GIB)}gib`;
}

/** An order as a payment must match it. */
export interface PayableOrderRow {
  amount_vnd: number;
  provider: string;
}

/** A payment that arrived, as its provider reports it. */
export interface ArrivedPayment {
  amountVnd: number;
  provider: string;
}

/**
 * Why a payment cannot settle an order, or null when it can: the money must be
 * exactly the amount the order recorded, through the provider the order was
 * placed with.
 */
export function paymentProblem(
  order: PayableOrderRow,
  paid: ArrivedPayment,
): "amount" | "provider" | null {
  if (paid.provider !== order.provider) return "provider";
  if (paid.amountVnd !== order.amount_vnd) return "amount";
  return null;
}

/** Money as a buyer reads it: `72.000đ`. */
export function vnd(amount: number): string {
  return `${amount.toLocaleString("vi-VN")}đ`;
}

/** A key's space as its buyer reads it: `500 GB`, `1,5 TB`. */
export function space(bytes: number): string {
  const gib = bytes / GIB;
  if (gib < 1024) return `${gib} GB`;
  return `${(gib / 1024).toLocaleString("vi-VN")} TB`;
}

/** An order reference (`OS` and 8 characters of the key alphabet) anywhere in a text. */
const REFERENCE = new RegExp(`OS[${PASS_KEY_ALPHABET}]{8}`, "g");

/**
 * The order references a payment's text holds, first one first, each once.
 * Banks add their own words around a transfer's content, change its case and
 * may drop the spaces, so the reference is looked for anywhere in it.
 */
export function referencesIn(text: string): string[] {
  return [...new Set(text.toUpperCase().match(REFERENCE) ?? [])];
}

/**
 * A text as transfers are compared: capital letters and digits only, without
 * accents (đ becomes D). Banks change the case, drop the spaces and the
 * accents of a transfer's content, and add their own words around it.
 */
function squeezed(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Mn}/gu, "")
    .replace(/[đĐ]/g, "D")
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "");
}

/**
 * Whether a payment's text marks it as a donation: it holds the instance's
 * donation content (`donation_memo`, such as "UNG HO ONESEND") anywhere,
 * whatever the bank did to its case, spaces and accents. Never true for an
 * empty content, which means the instance takes no donations by transfer.
 */
export function isDonation(text: string, memo: string): boolean {
  const mark = squeezed(memo);
  if (mark === "") return false;
  return squeezed(text).includes(mark);
}

/**
 * The conversation in the chat a donation was made in, or null: the code that
 * conversation gave (`SX` and 8 characters), which the QR code shown there puts
 * after the donation content.
 */
export function donationChat(text: string, memo: string): string | null {
  const marked = new RegExp(`${squeezed(memo)}(SX[${PASS_KEY_ALPHABET}]{8})`);
  return marked.exec(squeezed(text))?.[1] ?? null;
}
