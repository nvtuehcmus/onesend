import { useId } from "react";

import { Button } from "../../shared/components/ui";
import type { AnalyticsChoice } from "../../shared/lib/analytics";
import { chooseAnalytics, useAnalyticsPreference } from "../../shared/lib/analytics";
import { useI18n } from "../../shared/lib/i18n";

export function AnalyticsSwitch() {
  const { t } = useI18n();
  const titleId = useId();
  const preference = useAnalyticsPreference();
  if (preference === null) return null;
  let text = t("analytics.off");
  let action = t("analytics.turnOn");
  let next: AnalyticsChoice = "granted";
  if (preference === "on") {
    text = t("analytics.on");
    action = t("analytics.turnOff");
    next = "denied";
  }
  return (
    <section aria-labelledby={titleId} className="mt-10 border-t-2 border-ink pt-3">
      <h2 id={titleId} className="caps text-ink-3">
        {t("analytics.title")}
      </h2>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <p className="text-[0.95rem] leading-snug" data-testid="analytics-state">
          {text}
        </p>
        <Button size="sm" variant="secondary" onClick={() => chooseAnalytics(next)}>
          {action}
        </Button>
      </div>
    </section>
  );
}
