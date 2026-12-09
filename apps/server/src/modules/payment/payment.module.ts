import { plugins } from "../../bootstrap/plugins";
import { pluginNamed } from "../../config/plugin-named";
import type { PaymentPlugin } from "./ports/payment-plugin.port";
import type { PaymentProvider } from "./ports/payment.port";

export function createPayment(env: Env): PaymentProvider | null {
  const plugin = pluginNamed<PaymentPlugin>(env.PAYMENT, plugins.payment);
  return plugin(env);
}
