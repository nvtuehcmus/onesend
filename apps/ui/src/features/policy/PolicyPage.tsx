import { Icon, Sheet } from "../../shared/components/ui";
import { useI18n } from "../../shared/lib/i18n";
import { Markdown } from "../../shared/lib/markdown";
import type { PolicyName } from "../../shared/lib/router";
import { homePath, navigate, pathInLocale } from "../../shared/lib/router";
import { useTitle } from "../../shared/lib/title";
import { AnalyticsSwitch } from "../analytics/AnalyticsSwitch";
import { documentTitle, POLICY_DOCUMENTS } from "./documents";

export function PolicyPage({ document }: { document: PolicyName }) {
  const { t, locale } = useI18n();
  const home = homePath(locale);
  const source = POLICY_DOCUMENTS[locale][document];
  useTitle(`${documentTitle(source)} — onesend`);
  return (
    <Sheet size="text">
      <a
        href={home}
        onClick={(event) => {
          event.preventDefault();
          navigate(home);
        }}
        className="caps mb-7 inline-flex items-center gap-1.5 text-ink-2 underline-offset-4 hover:text-ink hover:underline"
      >
        <Icon name="forward" className="size-3.5 rotate-180" />
        {t("policy.back")}
      </a>
      <Markdown source={source} localLink={(path) => pathInLocale(path, locale) ?? path} />
      {document === "privacy" && <AnalyticsSwitch />}
    </Sheet>
  );
}
