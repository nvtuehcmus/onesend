import { Fragment, useState } from "react";

import { SOURCE_URL } from "../config/source";
import { ConsentBanner } from "../features/analytics/ConsentBanner";
import { ChatCorner } from "../features/chat/ChatCorner";
import { StartPage } from "../features/home/StartPage";
import { inChat, PayPage } from "../features/pay/PayPage";
import { ReportDialog } from "../features/report/ReportDialog";
import { SessionPage } from "../features/session/SessionPage";
import { PostagePaid } from "../features/sponsor/PostagePaid";
import { SupportPeek } from "../features/sponsor/SupportPeek";
import { LiveCount } from "../features/stats/LiveCount";
import { UpgradeButton } from "../features/upgrade/UpgradeButton";
import { GithubMark } from "../shared/components/GithubMark";
import { InternalLink } from "../shared/components/InternalLink";
import { later } from "../shared/components/later";
import { Button, cx, RubberStamp, Sheet, SheetTop } from "../shared/components/ui";
import type { Locale } from "../shared/lib/i18n";
import { LOCALES, setLocale, useI18n } from "../shared/lib/i18n";
import {
  GUIDES,
  homePath,
  navigate,
  pagePath,
  parseRoute,
  pathInLocale,
  usePathname,
} from "../shared/lib/router";
import { useTitle } from "../shared/lib/title";

const GuidePage = later(async () => (await import("../features/guide/GuidePage")).GuidePage);
const P2pPage = later(async () => (await import("../features/p2p/P2pPage")).P2pPage);
const PolicyPage = later(async () => (await import("../features/policy/PolicyPage")).PolicyPage);

const ON_DESK = "underline-offset-[5px] hover:text-desk-ink hover:underline";

function choose(locale: Locale, pathname: string): void {
  const moved = pathInLocale(pathname, locale);
  if (moved && moved !== pathname) {
    navigate(`${moved}${location.search}${location.hash}`, { replace: true });
  }
  setLocale(locale);
}

function LanguageSwitch() {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const labels: Record<Locale, string> = { en: "EN", vi: "VI" };
  return (
    <div
      role="group"
      aria-label={t("nav.language")}
      className="caps flex items-center gap-1 text-desk-soft"
    >
      {LOCALES.map((option, index) => {
        let look = "hover:text-desk-ink";
        if (locale === option) look = "text-desk-ink underline decoration-2";
        return (
          <Fragment key={option}>
            {index > 0 && <span aria-hidden>/</span>}
            <button
              type="button"
              aria-pressed={locale === option}
              onClick={() => choose(option, pathname)}
              className={cx("px-1.5 py-1 underline-offset-[5px]", look)}
            >
              {labels[option]}
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}

// A new tab, so a session's page and its transfers stay open behind it. Below 360px (a Galaxy
// Fold's outer screen is 344px) the header has no room for it beside the logo, the upgrade
// sticker and EN/VI, so it would push the page sideways.
function SourceLink() {
  const { t } = useI18n();
  return (
    <a
      href={SOURCE_URL}
      target="_blank"
      rel="noreferrer"
      aria-label={t("nav.source")}
      title={t("nav.source")}
      className="-m-1 p-1 text-desk-soft hover:text-desk-ink max-[360px]:hidden"
    >
      <GithubMark />
    </a>
  );
}

const PEEK = <SupportPeek />;

function NotFound() {
  const { t, locale } = useI18n();
  useTitle(`${t("notFound.title")} — onesend`);
  return (
    <Sheet size="narrow">
      <RubberStamp>{t("notFound.stamp")}</RubberStamp>
      <h1 className="display mt-7 text-[1.9rem]">{t("notFound.title")}</h1>
      <p className="mt-3 text-ink-2">{t("notFound.body")}</p>
      <Button className="mt-7" onClick={() => navigate(homePath(locale))}>
        {t("session.ended.home")}
      </Button>
    </Sheet>
  );
}

export function App() {
  const { t, locale } = useI18n();
  const route = parseRoute(usePathname());
  const [reporting, setReporting] = useState(false);
  const home = homePath(locale);
  let width = "max-w-[64rem]";
  if (route.name === "session") width = "max-w-[96rem]";
  if (route.name === "p2p") width = "max-w-[64rem] has-[.sheet-work]:max-w-[96rem]";
  let sessionCode: string | null = null;
  if (route.name === "session") sessionCode = route.code;

  if (route.name === "pay" && inChat()) return <PayPage />;
  return (
    <div className={cx("mx-auto flex min-h-dvh flex-col px-3 sm:px-6", width)}>
      <header className="flex items-center justify-between py-5 sm:py-7">
        <InternalLink to={home} className="flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="size-8" />
          <span className="text-[1.5rem] leading-none font-extrabold tracking-[-0.035em]">
            onesend
          </span>
        </InternalLink>
        <div className="flex items-center gap-2 sm:gap-5">
          <UpgradeButton />
          <LanguageSwitch />
          <SourceLink />
        </div>
      </header>

      <main className="flex-1 pb-10 sm:pb-14">
        <SheetTop.Provider value={PEEK}>
          {route.name === "home" && <StartPage />}
          {route.name === "p2p" && <P2pPage />}
          {route.name === "session" && <SessionPage key={route.code} code={route.code} />}
          {route.name === "pay" && <PayPage />}
          {route.name === "policy" && <PolicyPage document={route.document} />}
          {route.name === "guide" && <GuidePage guide={route.guide} />}
          {route.name === "not-found" && <NotFound />}
        </SheetTop.Provider>
        <PostagePaid />
      </main>

      <footer className="border-t border-desk-ink/15 py-6 text-[0.8rem] text-desk-soft">
        <nav
          aria-label={t("footer.guides")}
          className="flex flex-wrap items-baseline gap-x-5 gap-y-2 border-b border-desk-ink/10 pb-5"
        >
          {GUIDES.map((guide) => (
            <InternalLink
              key={guide}
              to={pagePath({ name: "guide", guide }, locale)}
              current={route.name === "guide" && route.guide === guide}
              className={ON_DESK}
            >
              {t(`guide.label.${guide}`)}
            </InternalLink>
          ))}
        </nav>
        <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-3 pt-5">
          <LiveCount />
          <span>{t("footer.source")}</span>
          <nav className="flex flex-wrap items-baseline gap-x-5 gap-y-2">
            <InternalLink
              to={pagePath({ name: "policy", document: "acceptable-use" }, locale)}
              className={ON_DESK}
            >
              {t("footer.aup")}
            </InternalLink>
            <InternalLink
              to={pagePath({ name: "policy", document: "terms" }, locale)}
              className={ON_DESK}
            >
              {t("footer.terms")}
            </InternalLink>
            <InternalLink
              to={pagePath({ name: "policy", document: "privacy" }, locale)}
              className={ON_DESK}
            >
              {t("footer.privacy")}
            </InternalLink>
            <button type="button" onClick={() => setReporting(true)} className={ON_DESK}>
              {t("footer.report")}
            </button>
          </nav>
        </div>
      </footer>

      <ReportDialog open={reporting} code={sessionCode} onClose={() => setReporting(false)} />
      <ConsentBanner />
      <ChatCorner />
    </div>
  );
}
