import { describe, expect, it } from "vitest";

import { LOCALES } from "../../../lib/i18n";
import { POLICIES } from "../../../lib/router";
import { documentSummary, documentTitle, POLICY_DOCUMENTS } from "../documents";

describe("a policy's title and summary", () => {
  it("are its first heading and the opening of its first paragraph, in whole sentences", () => {
    const source = [
      "# Rules of the house",
      "> Draft. Not reviewed.",
      "The **first** sentence names [the service](https://example.org). The second one says a little more.",
      "## Next",
      "More text.",
    ].join("\n\n");
    expect(documentTitle(source)).toBe("Rules of the house");
    expect(documentSummary(source)).toBe(
      "The first sentence names the service. The second one says a little more.",
    );
  });

  it("stop at the sentence that would make the summary longer than a search result shows", () => {
    const long = `# T\n\n${"A sentence of forty characters or so ok. ".repeat(6).trim()}`;
    const summary = documentSummary(long);
    expect(summary.length).toBeLessThanOrEqual(160);
    expect(summary.endsWith(".")).toBe(true);
    // One sentence is kept even when it alone is longer.
    expect(documentSummary(`# T\n\n${"word ".repeat(60)}end.`)).toMatch(/end\.$/);
  });

  it("exist for every published document, in every language", () => {
    for (const locale of LOCALES) {
      for (const name of POLICIES) {
        const source = POLICY_DOCUMENTS[locale][name];
        expect(documentTitle(source), `${locale} ${name}`).not.toBe("");
        const summary = documentSummary(source);
        expect(summary, `${locale} ${name}`).toMatch(/[.!?]$/);
        expect(summary, `${locale} ${name}`).not.toMatch(/\*\*|\[|>/);
      }
    }
  });
});
