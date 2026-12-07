import type { Sponsor } from "@onesend/shared/contract";
import { routes } from "@onesend/shared/contract";

import { useI18n } from "../../lib/i18n";

/** How a link that leaves for another site is opened: in a new tab that knows nothing of this one. */
export const OUTBOUND = { target: "_blank", rel: "sponsored noopener noreferrer" } as const;

/**
 * The sponsor, drawn as a postage-paid imprint: the box a sender who has paid
 * the postage prints where a stamp would go. It names who pays for the free
 * sessions, with a logo this origin serves, so the page loads nothing from
 * the sponsor. Shown under the sheet and in the support dialog.
 */
export function SponsorImprint({
  sponsor,
  testId = "sponsor",
}: {
  sponsor: Sponsor;
  testId?: string;
}) {
  const { t } = useI18n();
  return (
    <a href={sponsor.url} {...OUTBOUND} data-testid={testId} className="imprint">
      <span className="imprint-box">
        <span className="imprint-head">
          <span>{t("sponsor.paid")}</span>
          <span>{t("sponsor.mark")}</span>
        </span>
        <img
          src={routes.sponsorLogo(sponsor.id)}
          alt=""
          width={160}
          height={40}
          loading="lazy"
          decoding="async"
          className="imprint-logo"
        />
        <span className="imprint-text">
          {t("sponsor.by", { name: sponsor.name })}
          <span className="sr-only"> {t("sponsor.newTab")}</span>
        </span>
      </span>
    </a>
  );
}
