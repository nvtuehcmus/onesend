/**
 * Structured logs: one JSON object per line, so Workers Logs can filter by
 * field. Never pass a ticket, an access token, a grant or anything derived
 * from a key. Name a session by its random id, not its code: logs are kept
 * for days, and an ended session leaves nothing that leads back to it. An
 * abuse report is the exception; it names the code it reports.
 */
type Fields = Record<string, string | number | boolean | null | undefined>;

function write(level: "info" | "warn" | "error", event: string, fields: Fields): void {
  const line = JSON.stringify({ level, event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const log = {
  info: (event: string, fields: Fields = {}) => write("info", event, fields),
  warn: (event: string, fields: Fields = {}) => write("warn", event, fields),
  error: (event: string, fields: Fields = {}) => write("error", event, fields),
};

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
