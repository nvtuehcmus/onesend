import { utf8 } from "@onesend/shared/protocol";

import type { Chat } from "./contract";

/**
 * StepX's callbacks (stepx.vn): a POST to the address of a callback key, signed
 * as Standard Webhooks (standardwebhooks.com) has it, an HMAC-SHA256 of
 * `<webhook-id>.<webhook-timestamp>.<body>`. What StepX then says in the
 * conversation, for each event, is set on the assistant there.
 */
export interface StepxConfig {
  /** The callback key's address: `https://chat.api.stepx.vn/inbound/v1/ik_…`. */
  url: string;
  /** The callback key's secret: `whsec_` and base64. */
  secret: string;
}

/** The pauses before another try. With the time a try may take, they end before a Worker's 30 seconds do. */
const PAUSES_MS = [1_000, 3_000];
const TRY_MS = 8_000;

async function sign(secret: string, content: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    Uint8Array.from(atob(secret.replace(/^whsec_/, "")), (byte) => byte.charCodeAt(0)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, utf8(content));
  return `v1,${btoa(String.fromCharCode(...new Uint8Array(mac)))}`;
}

async function post({ url, secret }: StepxConfig, id: string, body: string): Promise<void> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": await sign(secret, `${id}.${timestamp}.${body}`),
    },
    body,
    signal: AbortSignal.timeout(TRY_MS),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error(`StepX answered ${response.status}`);
}

export function stepxChat(config: StepxConfig): Chat {
  return {
    async tell({ id, ref, event, data }) {
      const body = JSON.stringify({ ref, event, data });
      for (const pause of PAUSES_MS) {
        try {
          return await post(config, id, body);
        } catch {
          await new Promise((resolve) => setTimeout(resolve, pause));
        }
      }
      await post(config, id, body);
    },
  };
}
