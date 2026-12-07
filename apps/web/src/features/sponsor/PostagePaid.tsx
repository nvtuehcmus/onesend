import { useConfig } from "../../lib/config";
import { useI18n } from "../../lib/i18n";
import { usePass } from "../../lib/pass";
import { SponsorImprint } from "./SponsorImprint";

/** On the desk, just under the sheet. Centred, because sheets differ in width from page to page. */
const PLACE = "mt-6 flex justify-center sm:mt-8";

/**
 * The sponsor slot under the sheet: who pays for the free sessions, while a
 * sponsor is shown. An empty slot shows nothing here; the support dialog
 * (the puppy over the sheet) invites sponsors instead.
 *
 * A device with an active Plus key pays its own postage and sees no slot.
 */
export function PostagePaid() {
  const { t } = useI18n();
  const config = useConfig();
  const pass = usePass();

  // Wait for the key: on a Plus device the slot should never appear and then go.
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
