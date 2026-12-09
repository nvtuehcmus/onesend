import { useId } from "react";

import { InternalLink } from "../../shared/components/InternalLink";
import { Icon, Sheet } from "../../shared/components/ui";
import { useI18n } from "../../shared/lib/i18n";
import { Markdown } from "../../shared/lib/markdown";
import type { GuideName } from "../../shared/lib/router";
import { GUIDES, homePath, pagePath, pathInLocale } from "../../shared/lib/router";
import { useTitle } from "../../shared/lib/title";
import { GUIDE_DOCUMENTS, splitGuide } from "./documents";

const START_LINK =
  "inline-flex min-h-11 items-center justify-center gap-2 bg-ink px-5 text-[0.82rem] font-semibold tracking-[0.07em] whitespace-nowrap text-paper uppercase transition-colors [font-stretch:86%] hover:bg-blue active:translate-y-px";

function Start({ className }: { className?: string }) {
  const { t, locale } = useI18n();
  return (
    <aside className={className}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 border-[1.5px] border-manila-ink/45 bg-manila px-5 py-4 text-manila-ink">
        <p className="max-w-[28rem] text-[0.95rem] leading-snug">
          <strong className="font-semibold">{t("guide.start.title")}</strong>{" "}
          {t("guide.start.body")}
        </p>
        <InternalLink to={homePath(locale)} className={START_LINK}>
          {t("guide.start.button")}
          <Icon name="forward" />
        </InternalLink>
      </div>
    </aside>
  );
}

export function GuidePage({ guide }: { guide: GuideName }) {
  const { t, locale } = useI18n();
  const moreId = useId();
  const document = GUIDE_DOCUMENTS[locale][guide];
  useTitle(document.title);
  const { opening, rest } = splitGuide(document);
  const localLink = (path: string) => pathInLocale(path, locale) ?? path;
  let others: GuideName[] = [];
  if (guide !== "about") others = GUIDES.filter((name) => name !== guide);

  return (
    <Sheet size="text">
      <nav
        aria-label={t("guide.trail")}
        className="caps mb-7 flex flex-wrap items-center gap-x-2 gap-y-1 text-ink-3"
      >
        <InternalLink
          to={homePath(locale)}
          className="underline-offset-4 hover:text-ink hover:underline"
        >
          onesend
        </InternalLink>
        <span aria-hidden>/</span>
        <span aria-current="page" className="text-ink-2">
          {t(`guide.label.${guide}`)}
        </span>
      </nav>
      <Markdown source={opening} localLink={localLink} />
      <Start className="mt-7" />
      {rest && <Markdown source={rest} localLink={localLink} />}
      <Start className="mt-10" />
      {others.length > 0 && (
        <nav aria-labelledby={moreId} className="mt-10 border-t-2 border-ink pt-3">
          <h2 id={moreId} className="caps text-ink-3">
            {t("guide.more")}
          </h2>
          <ul className="mt-3 grid gap-x-8 gap-y-2.5 sm:grid-cols-2">
            {others.map((name) => (
              <li key={name}>
                <InternalLink
                  to={pagePath({ name: "guide", guide: name }, locale)}
                  className="font-semibold text-ink underline decoration-[1.5px] underline-offset-4 hover:text-blue"
                >
                  {t(`guide.label.${name}`)}
                </InternalLink>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </Sheet>
  );
}
