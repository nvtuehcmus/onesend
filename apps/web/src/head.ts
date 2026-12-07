import { GUIDE_DOCUMENTS } from "./features/guide/documents";
import { documentSummary, documentTitle, POLICY_DOCUMENTS } from "./features/policy/documents";
import type { Locale } from "./lib/i18n";
import { translate } from "./lib/i18n";
import type { Route } from "./lib/router";

/** What a page says about itself to the browser's tab, to search engines and to link previews. */
export interface PageHead {
  title: string;
  description: string;
}

export function pageHead(route: Route, locale: Locale): PageHead {
  if (route.name === "policy") {
    const source = POLICY_DOCUMENTS[locale][route.document];
    return { title: `${documentTitle(source)} — onesend`, description: documentSummary(source) };
  }
  if (route.name === "guide") {
    const { title, description } = GUIDE_DOCUMENTS[locale][route.guide];
    return { title, description };
  }
  if (route.name === "p2p") {
    return {
      title: translate(locale, "seo.p2pTitle"),
      description: translate(locale, "seo.p2pDescription"),
    };
  }
  const description = translate(locale, "seo.description");
  if (route.name === "home") return { title: translate(locale, "seo.title"), description };
  // A session's page and an unknown address are never indexed: the name is enough.
  return { title: "onesend", description };
}
