export function parseRange(header: string | null): { start: number; end: number | null } | null {
  if (header === null) return { start: 0, end: null };
  const match = /^bytes=(\d{1,15})-(\d{1,15})?$/.exec(header.trim());
  if (!match) return null;
  const start = Number(match[1]);
  if (match[2] === undefined) return { start, end: null };
  const end = Number(match[2]);
  if (end < start) return null;
  return { start, end };
}
