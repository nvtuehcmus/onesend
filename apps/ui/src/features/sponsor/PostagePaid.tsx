import { useConfig } from "../../shared/lib/config";
import { useI18n } from "../../shared/lib/i18n";
import { usePass } from "../../shared/lib/pass";
import { SponsorImprint } from "./SponsorImprint";

const PLACE = "mt-6 flex justify-center sm:mt-8";

export function PostagePaid() {
  const { t } = useI18n();
  const config = useConfig();
  const pass = usePass();

  if (!config || pass.status === "loading" || pass.status === "unknown") return null;
  if (pass.status === "ready" && pass.view.state === "active") return null;

  const { sponsor } = config.sponsorship;
  if (!sponsor) return null;
  return (
    <aside aria-label={t("sponsor.region")} className={PLACE}>
      <SponsorImprint sponsor={sponsor} />
    </aside>
  );
}
