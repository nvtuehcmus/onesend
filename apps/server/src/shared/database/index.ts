/**
 * The database: Cloudflare D1, bound to the Worker as `DB`. Its name and id
 * are configured in wrangler.jsonc (`d1_databases`), and its schema is the
 * numbered files in `migrations/` beside this file. Every repository reaches it through
 * `database(env)`, and builds its statements with the helpers below, which
 * hold D1's own limits.
 */

/** The Worker bindings the database needs. */
export interface DatabaseEnv {
  DB: D1Database;
}

export function database(env: DatabaseEnv): D1Database {
  return env.DB;
}

/** D1 binds at most this many values in one statement. */
export const MAX_BOUND_VALUES = 100;

/** `?, ?, ?` for an `IN (...)` list of `count` values. */
export function placeholders(count: number): string {
  if (count < 1) throw new RangeError("an IN list needs at least one value");
  return Array.from({ length: count }, () => "?").join(", ");
}

/**
 * Splits `values` into lists that fit one statement beside `reserved` other
 * bound values, so a long list never exceeds what D1 binds at once.
 */
export function inBatches<T>(values: readonly T[], reserved = 0): T[][] {
  const size = MAX_BOUND_VALUES - reserved;
  if (size < 1) throw new RangeError("no room left for the list");
  const out: T[][] = [];
  for (let start = 0; start < values.length; start += size) {
    out.push(values.slice(start, start + size));
  }
  return out;
}

/** A BLOB column as bytes: D1 hands one back as an array of numbers or as an ArrayBuffer, depending on the call. */
export function blobBytes(value: unknown): Uint8Array<ArrayBuffer> {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  return new Uint8Array(0);
}
