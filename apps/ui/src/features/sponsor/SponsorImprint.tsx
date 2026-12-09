import type { Sponsor } from "@onesend/server/contract";
import { routes } from "@onesend/server/contract";

import { useI18n } from "../../shared/lib/i18n";

export const OUTBOUND = { target: "_blank", rel: "sponsored noopener noreferrer" } as const;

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
