import { utf8 } from "../../../../shared/protocol";
import type { Chat } from "../../ports/chat.port";

export interface StepxConfig {
  url: string;
  secret: string;
}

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
