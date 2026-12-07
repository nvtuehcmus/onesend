import type { Locale } from "../../lib/i18n";
import type { GuideName } from "../../lib/router";
import aboutEn from "./content/en/about.md?raw";
import iphoneAndroidEn from "./content/en/iphone-android.md?raw";
import largeFilesEn from "./content/en/large-files.md?raw";
import phoneToPcEn from "./content/en/phone-to-pc.md?raw";
import textToPcEn from "./content/en/text-to-pc.md?raw";
import aboutVi from "./content/vi/about.md?raw";
import iphoneAndroidVi from "./content/vi/iphone-android.md?raw";
import largeFilesVi from "./content/vi/large-files.md?raw";
import phoneToPcVi from "./content/vi/phone-to-pc.md?raw";
import textToPcVi from "./content/vi/text-to-pc.md?raw";

/**
 * The guides: what onesend is (about), and how to do with it what people
 * search for. Each is a Markdown file in content/<language>/, which starts
 * with its fields between two `---` lines. The numbers in them (2 GB, 3 hours,
 * 20 GB, Plus's range) are the instance's limits on 5 December 2026: they are
 * rows of the database, so a change of limits means a change of these files.
 */
export interface Guide {
  /** The title of the page, for the browser's tab and for search results: at most 60 characters. */
  title: string;
  /** What a search result shows under the title: about 155 characters. */
  description: string;
  /** Its short name, for the links to it. */
  label: string;
  /** When it was first published, and last changed in substance (YYYY-MM-DD). */
  published: string;
  updated: string;
  /** The page's text, in the Markdown of src/lib/markdown.tsx; it starts with its heading. */
  body: string;
}

/** A question a guide answers in its last part, and the answer as plain text. */
export interface Question {
  question: string;
  answer: string;
}

type Field = "title" | "description" | "label" | "published" | "updated";

/** Splits a guide's file into its fields and its text. A file that breaks the form is an error. */
export function parseGuide(source: string): Guide {
  const head = /^---\n([\s\S]*?)\n---\n/.exec(source);
  if (!head) throw new Error("a guide starts with its fields between two --- lines");
  const fields = new Map<string, string>();
  for (const line of head[1]!.split("\n")) {
    const at = line.indexOf(": ");
    if (at === -1) throw new Error(`a guide's field is "name: value", not "${line}"`);
    fields.set(line.slice(0, at), line.slice(at + 2).trim());
  }
  const field = (name: Field): string => {
    const value = fields.get(name);
    if (!value) throw new Error(`a guide needs its ${name}`);
    return value;
  };
  return {
    title: field("title"),
    description: field("description"),
    label: field("label"),
    published: field("published"),
    updated: field("updated"),
    body: source.slice(head[0].length).trim(),
  };
}

const SOURCES: Record<Locale, Record<GuideName, string>> = {
  en: {
    about: aboutEn,
    "phone-to-pc": phoneToPcEn,
    "large-files": largeFilesEn,
    "iphone-android": iphoneAndroidEn,
    "text-to-pc": textToPcEn,
  },
  vi: {
    about: aboutVi,
    "phone-to-pc": phoneToPcVi,
    "large-files": largeFilesVi,
    "iphone-android": iphoneAndroidVi,
    "text-to-pc": textToPcVi,
  },
};

function parseAll(sources: Record<GuideName, string>): Record<GuideName, Guide> {
  const guides: Partial<Record<GuideName, Guide>> = {};
  for (const [name, source] of Object.entries(sources)) {
    guides[name as GuideName] = parseGuide(source);
  }
  return guides as Record<GuideName, Guide>;
}

export const GUIDE_DOCUMENTS: Record<Locale, Record<GuideName, Guide>> = {
  en: parseAll(SOURCES.en),
  vi: parseAll(SOURCES.vi),
};

/** A guide's heading: the first line of its text. */
export function guideHeading(guide: Guide): string {
  const heading = /^# (.+)$/m.exec(guide.body);
  if (!heading) return guide.label;
  return heading[1]!.trim();
}

/**
 * A guide's text in two: its heading and opening paragraphs, then the rest
 * from its first part (`## `) on. The page puts the way to start between them.
 */
export function splitGuide(guide: Guide): { opening: string; rest: string } {
  const at = guide.body.search(/^## /m);
  if (at === -1) return { opening: guide.body, rest: "" };
  return { opening: guide.body.slice(0, at).trim(), rest: guide.body.slice(at).trim() };
}

/** Markdown as the words a reader sees: link targets, emphasis and code marks dropped. */
function plain(markdown: string): string {
  return markdown
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The name of the part of a guide that holds its questions, in each language. */
const QUESTIONS_HEADING: Record<Locale, string> = {
  en: "Frequently asked questions",
  vi: "Câu hỏi thường gặp",
};

/**
 * The questions a guide answers: each `### ` under its questions part, with
 * the paragraphs that follow it as the answer. Search engines read them from
 * the page's structured data (FAQPage), so they must match the page.
 */
export function guideQuestions(guide: Guide, locale: Locale): Question[] {
  const lines = guide.body.split("\n");
  const start = lines.indexOf(`## ${QUESTIONS_HEADING[locale]}`);
  if (start === -1) return [];
  const questions: { question: string; answer: string[] }[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith("## ")) break;
    if (line.startsWith("### ")) {
      questions.push({ question: line.slice(4).trim(), answer: [] });
      continue;
    }
    const current = questions.at(-1);
    if (current && line.trim() !== "") current.answer.push(line);
  }
  return questions.map(({ question, answer }) => ({
    question: plain(question),
    answer: plain(answer.join(" ")),
  }));
}
