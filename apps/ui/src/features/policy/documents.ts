import type { Locale } from "../../shared/lib/i18n";
import type { PolicyName } from "../../shared/lib/router";
import acceptableUse from "../../shared/locale/en/policies/acceptable-use.md?raw";
import privacy from "../../shared/locale/en/policies/privacy.md?raw";
import terms from "../../shared/locale/en/policies/terms.md?raw";
import acceptableUseVi from "../../shared/locale/vi/policies/acceptable-use.md?raw";
import privacyVi from "../../shared/locale/vi/policies/privacy.md?raw";
import termsVi from "../../shared/locale/vi/policies/terms.md?raw";

export const POLICY_DOCUMENTS: Record<Locale, Record<PolicyName, string>> = {
  en: { "acceptable-use": acceptableUse, terms, privacy },
  vi: { "acceptable-use": acceptableUseVi, terms: termsVi, privacy: privacyVi },
};

export function documentTitle(source: string): string {
  const heading = /^# (.+)$/m.exec(source);
  if (!heading) return "";
  return heading[1]!.trim();
}

const SUMMARY_LENGTH = 160;

export function documentSummary(source: string): string {
  const blocks = source.split(/\n\s*\n/).map((block) => block.trim());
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
