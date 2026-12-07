import { vietQrPayload } from "@onesend/shared/contract";
import { fromHex, utf8 } from "@onesend/shared/protocol";
import { z } from "zod";

import type { PaymentNotice, PaymentProvider } from "./contract";
import { NoticeRefused } from "./contract";

/**
 * Bank transfers by VietQR, confirmed by SePay (sepay.vn).
 *
 * The buyer transfers the order's amount to the instance's bank account with
 * the order's reference as the transfer's content; the QR code fills both in.
 * SePay watches the account through the bank's API and posts a notice of each
 * transfer to `/api/payments/sepay`, signed with the webhook's secret key:
 * `X-SePay-Signature: sha256=<hex>`, an HMAC-SHA256 of
 * `<X-SePay-Timestamp>.<raw body>`.
 */
export interface SepayConfig {
  /** The receiving bank's six-digit BIN, such as 970422 for MB. */
  bankBin: string;
  /** The bank's name as buyers know it, such as "MB". */
  bankName: string;
  accountNumber: string;
  /** The account holder's name as the bank shows it. */
  accountName: string;
  /** The secret key of the SePay webhook (HMAC-SHA256). */
  webhookSecret: string;
}

/** How far a notice's timestamp may be from the present, either way. */
const NOTICE_WINDOW_SECONDS = 5 * 60;

/** The fields of SePay's notice that are read. Its other fields are ignored. */
const Transfer = z.object({
  id: z.number().int(),
  accountNumber: z.string(),
  transferType: z.string(),
  transferAmount: z.number().int().nonnegative(),
  content: z.string().nullish(),
  description: z.string().nullish(),
  code: z.string().nullish(),
});

/** Checks that a notice is SePay's, signed now, over exactly this body. */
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

    async readNotice(request: Request, now: number): Promise<PaymentNotice | null> {
      const body = await request.text();
      await verify(config.webhookSecret, request.headers, body, now);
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
