import type { PaymentInstructions } from "@onesend/shared/contract";

export type { PaymentInstructions };

/**
 * How a plan that is sold gets paid for.
 *
 * The application creates an order with a short reference and an amount. A
 * payment provider says what the buyer must do to pay it, and (for a real
 * provider) later tells the application that money arrived, in a notice the
 * application reads with `readNotice`; a payment of the order's exact amount
 * then settles the order.
 */
export interface PaymentProvider {
  /** The provider's name: what `/api/config` reports and what an order records it was placed with. */
  readonly kind: PaymentKind;

  /** What the buyer is shown to pay an order. */
  instructions(order: PayableOrder): PaymentInstructions;

  /**
   * Reads a notice the provider sent about money that moved. Throws
   * `NoticeRefused` when the request is not a genuine, current notice from
   * the provider. Null for a notice that can pay no order: money going out,
   * or money arriving in another account. Absent for a provider that sends
   * no notices.
   */
  readNotice?(request: Request, now: number): Promise<PaymentNotice | null>;

  /**
   * The bank account transfers are made to, for a provider that is paid by
   * bank transfer: also where a donation can be sent. Absent otherwise.
   */
  readonly account?: TransferAccount;
}

export type PaymentKind = "simulated" | "sepay";

/** A bank account that receives transfers, as a payer sees it and as a VietQR code names it. */
export interface TransferAccount {
  /** The bank's six-digit BIN, such as 970422 for MB. */
  bankBin: string;
  /** The bank's name as payers know it, such as "MB". */
  bankName: string;
  accountNumber: string;
  /** The account holder's name as the bank shows it. */
  accountName: string;
}

export interface PayableOrder {
  /** Short code that identifies the order, for example in a bank transfer's memo. */
  reference: string;
  amountVnd: number;
}

/** Money that arrived, as the provider reported it. */
export interface PaymentNotice {
  /** The provider's id for the transaction: logged, so that the owner can find it there. */
  transactionId: string;
  amountVnd: number;
  /** What the payment said about itself, such as a transfer's content: where the order's reference is. */
  text: string;
}

/** A request to the notice route that is not a genuine, current notice from the provider. */
export class NoticeRefused extends Error {
  constructor(readonly reason: "unsigned" | "stale" | "signature" | "malformed") {
    super(`payment notice refused: ${reason}`);
    this.name = "NoticeRefused";
  }
}
