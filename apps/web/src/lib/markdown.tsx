import type { ReactNode } from "react";

/**
 * Renders the small subset of Markdown the policy documents use: headings,
 * paragraphs, bulleted and numbered lists, block quotes, bold, code and links.
 * It builds React elements and never touches `innerHTML`, so a document
 * cannot inject markup.
 */

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

function safeHref(href: string): string | null {
  if (/^(https:\/\/|mailto:|\/)/.test(href)) return href;
  return null;
}

/** Writes the address of a link to another page of this site (one starting with `/`). */
export type LocalLink = (path: string) => string;

const AS_WRITTEN: LocalLink = (path) => path;

function inline(text: string, keyPrefix: string, local: LocalLink): ReactNode[] {
  return text.split(INLINE).map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code key={key} className="bg-well px-1 py-0.5 font-mono text-[0.85em]">
          {part.slice(1, -1)}
        </code>
      );
    }
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      let href = safeHref(link[2]!);
      if (!href) return link[1];
      if (href.startsWith("/")) href = local(href);
      let external: { rel?: string; target?: string } = {};
      if (href.startsWith("https://")) external = { rel: "noreferrer noopener", target: "_blank" };
      return (
        <a key={key} href={href} className="text-blue underline underline-offset-2" {...external}>
          {link[1]}
        </a>
      );
    }
    return part;
  });
}

export function Markdown({
  source,
  localLink = AS_WRITTEN,
}: {
  source: string;
  /** How links to the site's own pages are written, such as in the reader's language. */
  localLink?: LocalLink;
}) {
  const blocks: ReactNode[] = [];
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let index = 0;

  const collect = (matches: (line: string) => boolean, strip: (line: string) => string) => {
    const items: string[] = [];
    while (index < lines.length && matches(lines[index]!)) {
      items.push(strip(lines[index]!));
      index += 1;
    }
    return items;
  };

  while (index < lines.length) {
    const line = lines[index]!;
    const key = `block-${index}`;
    if (line.trim() === "") {
      index += 1;
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]!.length;
      const classes = [
        "display text-[clamp(1.7rem,4.5vw,2.3rem)]",
        "mt-10 border-t border-rule pt-5 text-[1.15rem] leading-snug font-bold",
        "mt-6 font-semibold",
      ][level - 1];
      const Tag = (["h1", "h2", "h3"] as const)[level - 1]!;
      blocks.push(
        <Tag key={key} className={classes}>
          {inline(heading[2]!, key, localLink)}
        </Tag>,
      );
      index += 1;
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items = collect(
        (l) => /^[-*]\s+/.test(l),
        (l) => l.replace(/^[-*]\s+/, ""),
      );
      blocks.push(
        <ul key={key} className="list-disc space-y-1.5 pl-5 marker:text-ink-3">
          {items.map((item, i) => (
            <li key={i}>{inline(item, `${key}-${i}`, localLink)}</li>
          ))}
        </ul>,
      );
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items = collect(
        (l) => /^\d+\.\s+/.test(l),
        (l) => l.replace(/^\d+\.\s+/, ""),
      );
      blocks.push(
        <ol key={key} className="list-decimal space-y-1.5 pl-5 marker:text-ink-3">
          {items.map((item, i) => (
            <li key={i}>{inline(item, `${key}-${i}`, localLink)}</li>
          ))}
        </ol>,
      );
      continue;
    }
    if (line.startsWith("> ")) {
      const quoted = collect(
        (l) => l.startsWith("> "),
        (l) => l.slice(2),
      );
      blocks.push(
        <blockquote
          key={key}
          className="border-[1.5px] border-manila-ink/45 bg-manila px-4 py-3 text-manila-ink"
        >
          {inline(quoted.join(" "), key, localLink)}
        </blockquote>,
      );
      continue;
    }
    // A paragraph runs until a blank line or the start of another kind of block.
    const paragraph = collect(
      (l) => l.trim() !== "" && !/^(#{1,3}\s|[-*]\s|\d+\.\s|> )/.test(l),
      (l) => l.trim(),
    );
    blocks.push(<p key={key}>{inline(paragraph.join(" "), key, localLink)}</p>);
  }

  return <div className="space-y-4 text-[0.95rem] leading-[1.7]">{blocks}</div>;
}
