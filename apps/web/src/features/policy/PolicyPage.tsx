import { Icon, Sheet } from "../../components/ui";
import { AnalyticsSwitch } from "../analytics/AnalyticsSwitch";
import { useI18n } from "../../lib/i18n";
import { Markdown } from "../../lib/markdown";
import type { PolicyName } from "../../lib/router";
import { homePath, navigate, pathInLocale } from "../../lib/router";
import { POLICY_DOCUMENTS } from "./documents";

export function PolicyPage({ document }: { document: PolicyName }) {
  const { t, locale } = useI18n();
  const home = homePath(locale);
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
      {/* The documents link to each other by their bare address: read them in this language. */}
      <Markdown
        source={POLICY_DOCUMENTS[locale][document]}
        localLink={(path) => pathInLocale(path, locale) ?? path}
      />
      {document === "privacy" && <AnalyticsSwitch />}
    </Sheet>
  );
}
