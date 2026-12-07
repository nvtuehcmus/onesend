import { Fragment, useEffect, useState } from "react";

import { InternalLink } from "./components/InternalLink";
import { Button, cx, RubberStamp, Sheet, SheetTop } from "./components/ui";
import { ConsentBanner } from "./features/analytics/ConsentBanner";
import { ChatCorner } from "./features/chat/ChatCorner";
import { GUIDE_DOCUMENTS } from "./features/guide/documents";
import { GuidePage } from "./features/guide/GuidePage";
import { StartPage } from "./features/home/StartPage";
import { P2pPage } from "./features/p2p/P2pPage";
import { inChat, PayPage } from "./features/pay/PayPage";
import { PolicyPage } from "./features/policy/PolicyPage";
import { ReportDialog } from "./features/report/ReportDialog";
import { SessionPage } from "./features/session/SessionPage";
import { LiveCount } from "./features/stats/LiveCount";
import { PostagePaid } from "./features/sponsor/PostagePaid";
import { SupportPeek } from "./features/sponsor/SupportPeek";
import { UpgradeButton } from "./features/upgrade/UpgradeButton";
import type { Locale } from "./lib/i18n";
import { LOCALES, setLocale, useI18n } from "./lib/i18n";
import { pageHead } from "./head";
import {
  GUIDES,
  homePath,
  navigate,
  pagePath,
  parseRoute,
  pathInLocale,
  usePathname,
} from "./lib/router";

/** Links and buttons that sit on the desk, around the sheet. */
const ON_DESK = "underline-offset-[5px] hover:text-desk-ink hover:underline";

/**
 * Switches the interface's language. A public page has an address per
 * language, so the switch also moves to the page's address in that language.
 */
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

/** The support button, the same element on every page. */
const PEEK = <SupportPeek />;

export function App() {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const route = parseRoute(pathname);
  const [reporting, setReporting] = useState(false);
  // The prerendered pages carry their own title; moving between pages updates it.
  useEffect(() => {
    document.title = pageHead(parseRoute(pathname), locale).title;
  }, [pathname, locale]);
  const home = homePath(locale);
  // A session is a place to work in: it gets the width of the window, up to a point.
  let width = "max-w-[64rem]";
  if (route.name === "session") width = "max-w-[96rem]";
  // So do two devices that share directly, once they are connected.
  if (route.name === "p2p") width = "max-w-[64rem] has-[.sheet-work]:max-w-[96rem]";
  let sessionCode: string | null = null;
  if (route.name === "session") sessionCode = route.code;

  // In the chat, the pay page is all there is to the app.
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
        <div className="flex items-center gap-3 sm:gap-5">
          <UpgradeButton />
          <LanguageSwitch />
        </div>
      </header>

      <main className="flex-1 pb-10 sm:pb-14">
        {/* The support button peeks over the top of whichever sheet the page shows. */}
        <SheetTop.Provider value={PEEK}>
          {route.name === "home" && <StartPage />}
          {route.name === "p2p" && <P2pPage />}
          {route.name === "session" && <SessionPage key={route.code} code={route.code} />}
          {route.name === "pay" && <PayPage />}
          {route.name === "policy" && <PolicyPage document={route.document} />}
          {route.name === "guide" && <GuidePage guide={route.guide} />}
          {route.name === "not-found" && (
            <Sheet size="narrow">
              <RubberStamp>{t("notFound.stamp")}</RubberStamp>
              <h1 className="display mt-7 text-[1.9rem]">{t("notFound.title")}</h1>
              <p className="mt-3 text-ink-2">{t("notFound.body")}</p>
              <Button className="mt-7" onClick={() => navigate(home)}>
                {t("session.ended.home")}
              </Button>
            </Sheet>
          )}
        </SheetTop.Provider>
        <PostagePaid />
      </main>

      <footer className="border-t border-desk-ink/15 py-6 text-[0.8rem] text-desk-soft">
        {/* What onesend is and how to use it: for readers, and the way search engines find the guides. */}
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
              {GUIDE_DOCUMENTS[locale][guide].label}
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
