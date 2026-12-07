import { describe, expect, it } from "vitest";

import { LOCALES } from "../../../lib/i18n";
import { GUIDES, isPublic, localeOfPath, parseRoute } from "../../../lib/router";
import {
  GUIDE_DOCUMENTS,
  guideHeading,
  guideQuestions,
  parseGuide,
  splitGuide,
} from "../documents";

const SAMPLE = [
  "---",
  "title: Send a thing – onesend",
  "description: How to send a thing.",
  "label: A thing",
  "published: 2026-12-05",
  "updated: 2026-12-06",
  "---",
  "# Send a thing",
  "",
  "The opening.",
  "",
  "## How",
  "",
  "Steps.",
  "",
  "## Frequently asked questions",
  "",
  "### Is it **free**?",
  "",
  "Yes. See [the plans](/en/about).",
  "",
  "And `nothing` to install.",
  "",
  "### Who reads it?",
  "",
  "No one.",
  "",
].join("\n");

describe("a guide's file", () => {
  it("is its fields, then its text from its heading on", () => {
    const guide = parseGuide(SAMPLE);
    expect(guide).toMatchObject({
      title: "Send a thing – onesend",
      description: "How to send a thing.",
      label: "A thing",
      published: "2026-12-05",
      updated: "2026-12-06",
    });
    expect(guide.body.startsWith("# Send a thing\n")).toBe(true);
    expect(guideHeading(guide)).toBe("Send a thing");
  });

  it("is refused when it breaks the form", () => {
    expect(() => parseGuide("# No fields")).toThrow(/between two ---/);
    expect(() => parseGuide(SAMPLE.replace("label: A thing\n", ""))).toThrow(/needs its label/);
    expect(() => parseGuide(SAMPLE.replace("label: A thing", "label"))).toThrow(/name: value/);
  });

  it("splits at its first part, where the page puts the way to start", () => {
    const { opening, rest } = splitGuide(parseGuide(SAMPLE));
    expect(opening).toBe("# Send a thing\n\nThe opening.");
    expect(rest.startsWith("## How")).toBe(true);
  });

  it("gives its questions with their answers as plain words", () => {
    expect(guideQuestions(parseGuide(SAMPLE), "en")).toEqual([
      { question: "Is it free?", answer: "Yes. See the plans. And nothing to install." },
      { question: "Who reads it?", answer: "No one." },
    ]);
    // The heading is in the guide's language: an English one in a Vietnamese guide is not it.
    expect(guideQuestions(parseGuide(SAMPLE), "vi")).toEqual([]);
  });
});

describe("the published guides", () => {
  const all = LOCALES.flatMap((locale) =>
    GUIDES.map((name) => ({ locale, name, guide: GUIDE_DOCUMENTS[locale][name] })),
  );

  it("have a title and a description a search result shows whole, and real dates", () => {
    for (const { locale, name, guide } of all) {
      const label = `${locale} ${name}`;
      expect(guide.title.length, label).toBeLessThanOrEqual(60);
      expect(guide.description.length, label).toBeGreaterThanOrEqual(110);
      expect(guide.description.length, label).toBeLessThanOrEqual(160);
      expect(guide.label.length, label).toBeLessThanOrEqual(30);
      for (const date of [guide.published, guide.updated]) {
        expect(date, label).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), label).toBe(date);
      }
      expect(guide.updated >= guide.published, label).toBe(true);
      expect(guide.body.startsWith("# "), label).toBe(true);
      // One heading of the first level: the page's own.
      expect(guide.body.match(/^# /gm), label).toHaveLength(1);
    }
  });

  it("differ from each other in title, description and heading", () => {
    for (const field of ["title", "description", "label"] as const) {
      expect(new Set(all.map(({ guide }) => guide[field])).size, field).toBe(all.length);
    }
    expect(new Set(all.map(({ guide }) => guideHeading(guide))).size).toBe(all.length);
  });

  it("link only to pages that exist, in their own language", () => {
    for (const { locale, name, guide } of all) {
      const links = [...guide.body.matchAll(/\]\((\/[^)\s]*)\)/g)].map((match) => match[1]!);
      expect(links.length, `${locale} ${name}`).toBeGreaterThan(0);
      for (const link of links) {
        const label = `${locale} ${name}: ${link}`;
        expect(isPublic(parseRoute(link)), label).toBe(true);
        expect(localeOfPath(link), label).toBe(locale);
      }
      // The outside world is reached by mail only.
      for (const [, target] of guide.body.matchAll(/\]\(([^)]*)\)/g)) {
        expect(target, `${locale} ${name}`).toMatch(/^(\/|mailto:)/);
      }
    }
  });

  it("each answer the same questions in every language", () => {
    for (const name of GUIDES) {
      const counts = LOCALES.map(
        (locale) => guideQuestions(GUIDE_DOCUMENTS[locale][name], locale).length,
      );
      expect(counts[0], name).toBeGreaterThanOrEqual(3);
      expect(new Set(counts).size, name).toBe(1);
      for (const locale of LOCALES) {
        for (const { question, answer } of guideQuestions(GUIDE_DOCUMENTS[locale][name], locale)) {
          expect(question, `${locale} ${name}`).toMatch(/\?$/);
          expect(answer.length, `${locale} ${name}: ${question}`).toBeGreaterThan(20);
        }
      }
    }
  });
});
