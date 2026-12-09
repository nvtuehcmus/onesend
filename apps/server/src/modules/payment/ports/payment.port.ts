import type { PaymentInstructions } from "../../../shared/contract";
import type {
  NoticeRequest,
  PayableOrder,
  PaymentKind,
  PaymentNotice,
  TransferAccount,
} from "../payment.types";

export interface PaymentProvider {
  readonly kind: PaymentKind;

  instructions(order: PayableOrder): PaymentInstructions;

  readNotice?(request: NoticeRequest, now: number): Promise<PaymentNotice | null>;

  readonly account?: TransferAccount;
}
