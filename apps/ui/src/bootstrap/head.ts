import { GUIDE_DOCUMENTS } from "../features/guide/documents";
import { documentSummary, documentTitle, POLICY_DOCUMENTS } from "../features/policy/documents";
import type { Locale } from "../shared/lib/i18n";
import { translate } from "../shared/lib/i18n";
import type { Route } from "../shared/lib/router";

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
  if (route.name === "not-found") {
    return { title: `${translate(locale, "notFound.title")} — onesend`, description };
  }
  return { title: "onesend", description };
}
