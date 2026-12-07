import type { Donation, Sponsorship, VietQrTransfer } from "@onesend/shared/contract";
import { vietQrPayload } from "@onesend/shared/contract";
import type { ReactNode, RefObject } from "react";
import { useId, useLayoutEffect, useRef, useState } from "react";

import { QrCode } from "../../components/QrCode";
import { Button, CopyButton, cx, Spinner } from "../../components/ui";
import { useConfig } from "../../lib/config";
import { formatVnd } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { usePass } from "../../lib/pass";
import { pagePath } from "../../lib/router";
import { TransferSlip } from "../pay/TransferSlip";
import { PuppySitting } from "./Puppy";
import { SponsorImprint } from "./SponsorImprint";

/** What a giver can pick with one tap, in dong. "Your choice" leaves the amount to them. */
const HELPINGS = [
  { amount: 20_000, name: "support.spoon" },
  { amount: 50_000, name: "support.bowl" },
  { amount: 100_000, name: "support.sack" },
] as const;

const LINK = "font-semibold text-blue underline decoration-[1.5px] underline-offset-4";

/** A link to another page of this site, or to the contact, opened beside this one. */
const BESIDE = { target: "_blank", rel: "noopener noreferrer" } as const;

/** The text of a contact address: the address of an email link, or a web address without its scheme. */
export function addressText(address: string): string {
  if (address.startsWith("mailto:")) return address.slice("mailto:".length).split("?")[0] ?? "";
  return address.replace(/^https:\/\//, "").replace(/\/$/, "");
}

function chip(selected: boolean): "primary" | "secondary" {
  if (selected) return "primary";
  return "secondary";
}

/** A gift by bank transfer: an amount to pick, the VietQR code for it, and the same details to type. */
export function Donate({
  donation,
  brief = false,
}: {
  donation: Donation;
  /** In as little room as a chat has. */
  brief?: boolean;
}) {
  const { t, locale } = useI18n();
  const [amount, setAmount] = useState<number | null>(HELPINGS[1].amount);
  const copy = { label: t("share.copy"), copiedLabel: t("share.copied") };

  const transfer: VietQrTransfer = {
    bankBin: donation.bankBin,
    accountNumber: donation.accountNumber,
    memo: donation.memo,
  };
  let shownAmount: ReactNode = <span className="text-ink-3">{t("support.typeAmount")}</span>;
  if (amount !== null) {
    transfer.amountVnd = amount;
    shownAmount = (
      <>
        <span className="font-mono text-[1.05rem] font-semibold text-ink">
          {formatVnd(amount, locale)}
        </span>
        <CopyButton text={String(amount)} {...copy} />
      </>
    );
  }

  let row = "flex flex-wrap gap-2";
  if (brief)
    row = "grid grid-cols-4 gap-1.5 [&>button]:px-0 [&>button]:py-1 [&>button]:leading-tight";
  const amounts = (
    <div role="group" aria-label={t("support.amounts")} className={row}>
      {HELPINGS.map((helping) => (
        <Button
          key={helping.name}
          size="sm"
          variant={chip(amount === helping.amount)}
          aria-pressed={amount === helping.amount}
          onClick={() => setAmount(helping.amount)}
        >
          <span>
            {t(helping.name)} {brief && <br />}
            {formatVnd(helping.amount, locale)}
          </span>
        </Button>
      ))}
      <Button
        size="sm"
        variant={chip(amount === null)}
        aria-pressed={amount === null}
        onClick={() => setAmount(null)}
      >
        {t("support.anyAmount")}
      </Button>
    </div>
  );

  if (brief) {
    return (
      <>
        {amounts}
        <TransferSlip to={donation} qr={vietQrPayload(transfer)} label={t("support.qr")} />
      </>
    );
  }
  return (
    <>
      {amounts}
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <QrCode text={vietQrPayload(transfer)} label={t("support.qr")} />
        {/* Beside the code where there is room, below it on a phone. */}
        <dl className="grid min-w-0 flex-1 basis-60 grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2.5">
          <dt className="caps text-ink-3">{t("checkout.bank")}</dt>
          <dd className="text-ink">{donation.bankName}</dd>
          <dt className="caps text-ink-3">{t("checkout.account")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span data-testid="donation-account" className="code text-ink">
              {donation.accountNumber}
            </span>
            <CopyButton text={donation.accountNumber} {...copy} />
          </dd>
          <dt className="caps text-ink-3">{t("checkout.accountName")}</dt>
          <dd className="text-ink">{donation.accountName}</dd>
          <dt className="caps text-ink-3">{t("checkout.amount")}</dt>
          <dd className="flex flex-wrap items-center gap-2">{shownAmount}</dd>
          <dt className="caps text-ink-3">{t("checkout.memo")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span data-testid="donation-memo" className="code text-ink">
              {donation.memo}
            </span>
            <CopyButton text={donation.memo} {...copy} />
          </dd>
        </dl>
      </div>
      <p className="text-[0.85rem] leading-snug text-ink-3">
        {t("support.scan")} {t("support.gift")}{" "}
        <a
          href={pagePath({ name: "policy", document: "terms" }, locale)}
          {...BESIDE}
          className={LINK}
        >
          {t("footer.terms")}
          <span className="sr-only"> {t("sponsor.newTab")}</span>
        </a>
        .
      </p>
    </>
  );
}

/** Who sponsors the free sessions, and how to become a sponsor. */
function Sponsors({ sponsor, contact }: Pick<Sponsorship, "sponsor" | "contact">) {
  const { t } = useI18n();
  if (!sponsor && !contact) return null;

  let invite: ReactNode = null;
  if (contact) {
    let opening = {};
    if (contact.startsWith("https:")) opening = BESIDE;
    invite = (
      <>
        {t("support.invite")}{" "}
        <a href={contact} {...opening} data-testid="support-invite" className={LINK}>
          {addressText(contact)}
        </a>
      </>
    );
  }

  return (
    <section className="mt-6 border-t-2 border-ink">
      <h3 className="tab">{t("support.sponsors")}</h3>
      <div className="space-y-3 pt-5">
        {sponsor && <SponsorImprint sponsor={sponsor} testId="support-sponsor" />}
        {(!sponsor || contact) && (
          <p className="text-[0.9rem] leading-relaxed text-ink-2">
            {!sponsor && `${t("support.noSponsor")} `}
            {invite}
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * What the support dialog says: a line on why, a gift by bank transfer when
 * the instance takes one, its sponsors, and the paid plan. The puppy sits
 * in the corner, in `seat`, unless it is jumping there or away (`seated`).
 * `sponsorship` is null while the configuration loads.
 */
export function SupportContent({
  sponsorship,
  offerPlus,
  titleId,
  onUpgrade,
  seat,
  seated = true,
}: {
  sponsorship: Sponsorship | null;
  offerPlus: boolean;
  titleId: string;
  onUpgrade: () => void;
  seat?: RefObject<SVGSVGElement | null>;
  seated?: boolean;
}) {
  const { t } = useI18n();
  return (
    <>
      <div className="flex items-end justify-between gap-4">
        <div className="min-w-0 pt-1">
          <p className="caps text-red-ink">{t("support.button")}</p>
          <h2 id={titleId} className="display mt-2 text-[1.55rem]">
            {t("support.title")}
          </h2>
          <p className="mt-3 text-[0.95rem] leading-relaxed text-ink-2">{t("support.lead")}</p>
        </div>
        {/* Its feet on the line the next part starts with, 1.5rem (mt-6) below. */}
        <PuppySitting ref={seat} className={cx("pup-seat -mb-6", !seated && "pup-seat-empty")} />
      </div>
      {!sponsorship && (
        <p role="status" className="mt-6 flex items-center gap-2 text-ink-3">
          <Spinner />
          {t("support.loading")}
        </p>
      )}
      {sponsorship?.donation && (
        <section className="mt-6 border-t-2 border-ink">
          <h3 className="tab">{t("support.transfer")}</h3>
          <div className="space-y-4 pt-5">
            <Donate donation={sponsorship.donation} />
          </div>
        </section>
      )}
      {sponsorship && <Sponsors sponsor={sponsorship.sponsor} contact={sponsorship.contact} />}
      {offerPlus && (
        <p className="mt-6 border-t border-rule pt-4 text-[0.9rem] leading-relaxed text-ink-2">
          {t("support.plus")}{" "}
          <button type="button" data-testid="support-plus" className={LINK} onClick={onUpgrade}>
            {t("support.plusLink")}
          </button>
        </p>
      )}
    </>
  );
}

/**
 * The support dialog, on the platform's own `<dialog>` (focus, Escape, the
 * page behind made inert). It opens as soon as it is drawn. Asked to close,
 * by the button, Escape or a press on the dimmed page around it, it leaves
 * the closing to `onRequestClose`, which has the puppy jump home first and
 * closes `ref`; `onClosed` runs once it has closed, however that happened.
 * The puppy's motion fades it in and out through `ref` too. `onUpgrade`
 * asks for the plan dialog in its place.
 */
export function SupportDialog({
  ref,
  seat,
  seated,
  onRequestClose,
  onClosed,
  onUpgrade,
}: {
  ref: RefObject<HTMLDialogElement | null>;
  seat: RefObject<SVGSVGElement | null>;
  seated: boolean;
  onRequestClose: () => void;
  onClosed: () => void;
  onUpgrade: () => void;
}) {
  const { t } = useI18n();
  const config = useConfig();
  const pass = usePass();
  const pressedOutside = useRef(false);
  const titleId = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
  }, [ref]);

  // A device with a key already has the plan.
  const active = pass.status === "ready" && pass.view.state === "active";
  let sponsorship: Sponsorship | null = null;
  if (config) sponsorship = config.sponsorship;

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-testid="support-dialog"
      onClose={onClosed}
      onCancel={(event) => {
        event.preventDefault();
        onRequestClose();
      }}
      onPointerDown={(event) => {
        pressedOutside.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        // The dialog itself is the target only around its content: on the dimmed page.
        if (pressedOutside.current && event.target === event.currentTarget) onRequestClose();
      }}
      className="dialog m-auto max-h-[calc(100dvh-1.5rem)] w-[min(36rem,calc(100vw-1.5rem))] overflow-y-auto p-0"
    >
      <div className="px-5 pt-6 sm:px-8 sm:pt-8">
        <SupportContent
          sponsorship={sponsorship}
          offerPlus={Boolean(config?.upgrade) && !active}
          titleId={titleId}
          onUpgrade={onUpgrade}
          seat={seat}
          seated={seated}
        />
        {/* Always in reach: in a short window the rest of the dialog scrolls under it. */}
        <div className="sticky bottom-0 -mx-5 mt-6 flex justify-end border-t border-rule bg-paper px-5 py-4 sm:-mx-8 sm:px-8">
          <Button variant="secondary" onClick={onRequestClose}>
            {t("common.close")}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
