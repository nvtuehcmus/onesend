import type { PaymentPlugin } from "../../ports/payment-plugin.port";
import { sepayPayment } from "./sepay.adapter";

export const sepayPaymentPlugin: PaymentPlugin = (env) => {
  if (
    !env.SEPAY_BANK_BIN ||
    !env.SEPAY_BANK_NAME ||
    !env.SEPAY_ACCOUNT_NUMBER ||
    !env.SEPAY_ACCOUNT_NAME ||
    !env.SEPAY_WEBHOOK_SECRET
  ) {
    throw new Error(
      "SePay payment needs SEPAY_BANK_BIN, SEPAY_BANK_NAME, SEPAY_ACCOUNT_NUMBER, SEPAY_ACCOUNT_NAME and SEPAY_WEBHOOK_SECRET",
    );
  }
  return sepayPayment({
    bankBin: env.SEPAY_BANK_BIN,
    bankName: env.SEPAY_BANK_NAME,
    accountNumber: env.SEPAY_ACCOUNT_NUMBER,
    accountName: env.SEPAY_ACCOUNT_NAME,
    webhookSecret: env.SEPAY_WEBHOOK_SECRET,
  });
};
