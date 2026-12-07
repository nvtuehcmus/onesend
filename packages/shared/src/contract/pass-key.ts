/**
 * The shape of a plan key, shared by the server that issues it and the web app
 * that asks for it to be typed.
 *
 * A key is 20 characters of Crockford's base 32 (digits and capital letters
 * without I, L, O and U), shown in groups of four: about 100 random bits. It is
 * forgiving to type: case, spaces and dashes do not matter, and the letters a
 * person may confuse with digits are read as those digits.
 */

export const PASS_KEY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const PASS_KEY_LENGTH = 20;

/** A key as typed, reduced to its 20 characters. Null when it cannot be a key. */
export function normalizePassKey(text: string): string | null {
  const cleaned = text.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (cleaned.length !== PASS_KEY_LENGTH) return null;
  for (const character of cleaned) {
    if (!PASS_KEY_ALPHABET.includes(character)) return null;
  }
  return cleaned;
}

/** A key in groups of four, as people see it: `K7QM-2XVA-9RTC-HB4E-0PZN`. */
export function formatPassKey(text: string): string {
  const cleaned = text.toUpperCase().replace(/[^0-9A-Z]/g, "");
  return (cleaned.match(/.{1,4}/g) ?? []).join("-");
}
