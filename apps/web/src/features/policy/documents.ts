import acceptableUse from "../../../../../policies/acceptable-use.md?raw";
import privacy from "../../../../../policies/privacy.md?raw";
import terms from "../../../../../policies/terms.md?raw";
import acceptableUseVi from "../../../../../policies/vi/acceptable-use.md?raw";
import privacyVi from "../../../../../policies/vi/privacy.md?raw";
import termsVi from "../../../../../policies/vi/terms.md?raw";
import type { Locale } from "../../lib/i18n";
import type { PolicyName } from "../../lib/router";

/**
 * The same files the repository publishes under `policies/` (English) and
 * `policies/vi/` (Vietnamese), so the page and the repository cannot differ.
 */
export const POLICY_DOCUMENTS: Record<Locale, Record<PolicyName, string>> = {
  en: { "acceptable-use": acceptableUse, terms, privacy },
  vi: { "acceptable-use": acceptableUseVi, terms: termsVi, privacy: privacyVi },
};

/** A document's title: its first heading. */
export function documentTitle(source: string): string {
  const heading = /^# (.+)$/m.exec(source);
  if (!heading) return "";
  return heading[1]!.trim();
}

/** About as much as a search result shows of a page's description. */
const SUMMARY_LENGTH = 160;

/**
 * What a search result or a shared link shows for a document: its first
 * paragraph of prose, in whole sentences, cut where a result would cut it.
 * Taken from the document itself, so the two cannot disagree.
 */
export function documentSummary(source: string): string {
  const blocks = source.split(/\n\s*\n/).map((block) => block.trim());
  // Headings, the draft notice (a quote), lists and tables are not prose.
  const paragraph = blocks.find((block) => block !== "" && !/^[#>|*-]/.test(block)) ?? "";
  const text = paragraph
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ");
  let summary = "";
  for (const sentence of text.split(/(?<=[.!?])\s+/)) {
    if (summary !== "" && summary.length + 1 + sentence.length > SUMMARY_LENGTH) break;
    if (summary === "") summary = sentence;
    else summary = `${summary} ${sentence}`;
  }
  return summary;
}
