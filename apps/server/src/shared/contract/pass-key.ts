export const PASS_KEY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const PASS_KEY_LENGTH = 20;

export function normalizePassKey(text: string): string | null {
  const cleaned = text.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (cleaned.length !== PASS_KEY_LENGTH) return null;
  for (const character of cleaned) {
    if (!PASS_KEY_ALPHABET.includes(character)) return null;
  }
  return cleaned;
}

export function formatPassKey(text: string): string {
  const cleaned = text.toUpperCase().replace(/[^0-9A-Z]/g, "");
  return (cleaned.match(/.{1,4}/g) ?? []).join("-");
}
