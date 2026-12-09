import type { PaymentPlugin } from "../../ports/payment-plugin.port";

export const simulatedPaymentPlugin: PaymentPlugin = () => ({
  kind: "simulated",
  instructions: () => ({ kind: "simulated" }),
});
