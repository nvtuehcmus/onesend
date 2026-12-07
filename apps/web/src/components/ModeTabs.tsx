import { useI18n } from "../lib/i18n";
import { homePath, pagePath } from "../lib/router";
import { InternalLink } from "./InternalLink";

/** The two ways to send, as folder tabs at the top of the sheet. Each is a page. */
export function ModeTabs({ mode }: { mode: "code" | "p2p" }) {
  const { t, locale } = useI18n();
  return (
    <nav aria-label={t("mode.label")} className="mode-tabs">
      <InternalLink to={homePath(locale)} current={mode === "code"} className="mode-tab">
        {t("mode.code")}
      </InternalLink>
      <InternalLink
        to={pagePath({ name: "p2p" }, locale)}
        current={mode === "p2p"}
        className="mode-tab"
      >
        {t("mode.p2p")}
      </InternalLink>
    </nav>
  );
}
