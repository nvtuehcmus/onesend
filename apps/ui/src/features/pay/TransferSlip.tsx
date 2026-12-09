import type { Donation } from "@onesend/server/contract";
import type { ReactNode } from "react";

import { QrCode } from "../../shared/components/QrCode";
import { CopyButton } from "../../shared/components/ui";
import { formatVnd } from "../../shared/lib/format";
import { useI18n } from "../../shared/lib/i18n";

function Detail({ name, text, children }: { name: string; text: string; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-[1fr_auto] items-center gap-x-2">
      <dt className="caps text-ink-3">{name}</dt>
      <dd>
        <CopyButton text={text} label={t("share.copy")} copiedLabel={t("share.copied")} />
      </dd>
      <dd className="col-span-2 text-ink">{children}</dd>
    </div>
  );
}

export function TransferSlip({
  to,
  qr,
  label,
  amountVnd,
}: {
  to: Omit<Donation, "bankBin">;
  qr: string;
  label: string;
  amountVnd?: number;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="flex flex-wrap items-start gap-3">
      <QrCode text={qr} label={label} />
      <dl className="min-w-0 flex-1 basis-28 space-y-2 [&_button]:min-h-6 [&_button]:px-1.5">
        <Detail name={to.bankName} text={to.accountNumber}>
          <span className="code">{to.accountNumber}</span>
          <span className="block text-[0.85rem]">{to.accountName}</span>
        </Detail>
        {amountVnd !== undefined && (
          <Detail name={t("checkout.amount")} text={String(amountVnd)}>
            <span className="code">{formatVnd(amountVnd, locale)}</span>
          </Detail>
        )}
        <Detail name={t("checkout.memo")} text={to.memo}>
          <span data-testid="pay-memo" className="code">
            {to.memo}
          </span>
        </Detail>
      </dl>
    </div>
  );
}
