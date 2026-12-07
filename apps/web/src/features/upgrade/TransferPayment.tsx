import type { PaymentInstructions } from "@onesend/shared/contract";

import { QrCode } from "../../components/QrCode";
import { CopyButton, Spinner } from "../../components/ui";
import { formatVnd } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { TransferSlip } from "../pay/TransferSlip";

type Transfer = Extract<PaymentInstructions, { kind: "transfer" }>;

/**
 * How to pay an order by bank transfer: the VietQR code to scan and the same
 * details to type by hand. The key the order buys is shown only once the
 * money has arrived (the dialog's "bought" step).
 */
export function TransferPayment({
  payment,
  brief = false,
}: {
  payment: Transfer;
  /** In as little room as a chat has. */
  brief?: boolean;
}) {
  const { t, locale } = useI18n();
  const copy = { label: t("share.copy"), copiedLabel: t("share.copied") };
  if (brief) {
    return (
      <>
        <TransferSlip
          to={payment}
          qr={payment.qr}
          label={t("checkout.qr")}
          amountVnd={payment.amountVnd}
        />
        <p className="text-[0.8rem] text-manila-ink">{t("checkout.exact")}</p>
      </>
    );
  }
  return (
    <>
      <p>{t("checkout.transferLead")}</p>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <QrCode text={payment.qr} label={t("checkout.qr")} />
        {/* Beside the code where there is room, below it on a phone. */}
        <dl className="grid min-w-0 flex-1 basis-72 grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2.5">
          <dt className="caps text-ink-3">{t("checkout.bank")}</dt>
          <dd className="text-ink">{payment.bankName}</dd>
          <dt className="caps text-ink-3">{t("checkout.account")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span data-testid="transfer-account" className="code text-ink">
              {payment.accountNumber}
            </span>
            <CopyButton text={payment.accountNumber} {...copy} />
          </dd>
          <dt className="caps text-ink-3">{t("checkout.accountName")}</dt>
          <dd className="text-ink">{payment.accountName}</dd>
          <dt className="caps text-ink-3">{t("checkout.amount")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[1.05rem] font-semibold text-ink">
              {formatVnd(payment.amountVnd, locale)}
            </span>
            <CopyButton text={String(payment.amountVnd)} {...copy} />
          </dd>
          <dt className="caps text-ink-3">{t("checkout.memo")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span data-testid="transfer-memo" className="code text-[1.05rem] text-ink">
              {payment.memo}
            </span>
            <CopyButton text={payment.memo} {...copy} />
          </dd>
        </dl>
      </div>
      <p className="border-[1.5px] border-manila-ink/45 bg-manila px-3.5 py-3 text-manila-ink">
        {t("checkout.exact")}
      </p>
      <p role="status" className="flex items-center gap-2 border-t-2 border-ink pt-4 text-ink-2">
        <Spinner />
        {t("checkout.waiting")}
      </p>
      <p className="text-[0.85rem] text-ink-3">{t("checkout.kept")}</p>
    </>
  );
}
