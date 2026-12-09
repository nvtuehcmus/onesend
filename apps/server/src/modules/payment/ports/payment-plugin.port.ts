import type { PaymentProvider } from "./payment.port";

export type PaymentPlugin = (env: Env) => PaymentProvider | null;
