import { InternalLink } from "../../components/InternalLink";
import { Button } from "../../components/ui";
import { chooseAnalytics, useAnalytics } from "../../lib/analytics";
import { useI18n } from "../../lib/i18n";
import { pagePath } from "../../lib/router";

/**
 * Asks a visitor whose country's law wants consent first whether the public
 * pages may use Google Analytics. Nothing loads before the answer, and either
 * answer is one click: declining is as easy as allowing.
 */
export function ConsentBanner() {
  const { t, locale } = useI18n();
  const state = useAnalytics();
  if (state !== "ask") return null;
  return (
    <section
      aria-label={t("analytics.title")}
      className="sheet fixed inset-x-3 bottom-3 z-50 sm:inset-x-auto sm:right-6 sm:bottom-6 sm:w-[26rem]"
    >
      <div className="px-5 py-4">
        <p className="text-[0.88rem] leading-snug text-ink-2">
          {t("consent.text")}{" "}
          <InternalLink
            to={pagePath({ name: "policy", document: "privacy" }, locale)}
            className="text-blue underline underline-offset-2"
          >
            {t("consent.privacy")}
          </InternalLink>
        </p>
        <div className="mt-3.5 flex flex-wrap gap-2.5">
          <Button size="sm" variant="secondary" onClick={() => chooseAnalytics("denied")}>
            {t("consent.decline")}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => chooseAnalytics("granted")}>
            {t("consent.allow")}
          </Button>
        </div>
      </div>
    </section>
  );
}
