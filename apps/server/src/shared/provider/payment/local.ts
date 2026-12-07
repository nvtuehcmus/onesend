import type { PaymentProvider } from "./contract";

/**
 * Payment without money, for development and tests. The application confirms
 * such orders itself, and refuses to on any address that could be public.
 */
export function simulatedPayment(): PaymentProvider {
  return {
    kind: "simulated",
    instructions: () => ({ kind: "simulated" }),
  };
}
