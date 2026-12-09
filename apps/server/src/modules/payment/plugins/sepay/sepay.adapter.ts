import { z } from "zod";

import { vietQrPayload } from "../../../../shared/contract";
import { fromHex, utf8 } from "../../../../shared/protocol";
import { NoticeRefused } from "../../payment.errors";
import type { NoticeRequest, PaymentNotice } from "../../payment.types";
import type { PaymentProvider } from "../../ports/payment.port";

export interface SepayConfig {
  bankBin: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  webhookSecret: string;
}

const NOTICE_WINDOW_SECONDS = 5 * 60;

const Transfer = z.object({
  id: z.number().int(),
  accountNumber: z.string(),
  transferType: z.string(),
  transferAmount: z.number().int().nonnegative(),
  content: z.string().nullish(),
  description: z.string().nullish(),
  code: z.string().nullish(),
});

async function verify(secret: string, headers: Headers, body: string, now: number): Promise<void> {
  const signature = /^sha256=([0-9a-fA-F]{64})$/.exec(headers.get("x-sepay-signature") ?? "");
  const timestamp = headers.get("x-sepay-timestamp") ?? "";
  if (!signature || !/^\d{1,12}$/.test(timestamp)) throw new NoticeRefused("unsigned");
  if (Math.abs(now / 1000 - Number(timestamp)) > NOTICE_WINDOW_SECONDS) {
    throw new NoticeRefused("stale");
  }
  const key = await crypto.subtle.importKey(
    "raw",
    utf8(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const genuine = await crypto.subtle.verify(
    "HMAC",
    key,
    fromHex(signature[1]!.toLowerCase()),
    utf8(`${timestamp}.${body}`),
  );
  if (!genuine) throw new NoticeRefused("signature");
}

export function sepayPayment(config: SepayConfig): PaymentProvider {
  return {
    kind: "sepay",

    instructions: (order) => ({
      kind: "transfer",
      bankName: config.bankName,
      accountNumber: config.accountNumber,
      accountName: config.accountName,
      amountVnd: order.amountVnd,
      memo: order.reference,
      qr: vietQrPayload({
        bankBin: config.bankBin,
        accountNumber: config.accountNumber,
        amountVnd: order.amountVnd,
        memo: order.reference,
      }),
    }),

    account: {
      bankBin: config.bankBin,
      bankName: config.bankName,
      accountNumber: config.accountNumber,
      accountName: config.accountName,
    },

    async readNotice({ headers, body }: NoticeRequest, now): Promise<PaymentNotice | null> {
      await verify(config.webhookSecret, headers, body, now);
      let parsed: z.infer<typeof Transfer>;
      try {
        parsed = Transfer.parse(JSON.parse(body));
      } catch {
        throw new NoticeRefused("malformed");
      }
      if (parsed.transferType !== "in") return null;
      if (parsed.accountNumber !== config.accountNumber) return null;
      const said = [parsed.code, parsed.content, parsed.description].filter(
        (part): part is string => typeof part === "string" && part.length > 0,
      );
      return {
        transactionId: String(parsed.id),
        amountVnd: parsed.transferAmount,
        text: said.join(" "),
      };
    },
  };
}
