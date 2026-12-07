import type { PaymentProvider } from "./contract";

import type { ProviderEnv } from "../wiring";
import { wirePayment } from "../wiring";

export type {
  PayableOrder,
  PaymentInstructions,
  PaymentKind,
  PaymentNotice,
  PaymentProvider,
  TransferAccount,
} from "./contract";
export { NoticeRefused } from "./contract";

/** The payment provider this instance is configured with, or null when it sells nothing. */
export function createPayment(env: ProviderEnv): PaymentProvider | null {
  return wirePayment(env);
}
