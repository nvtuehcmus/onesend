export const MIN_PASSWORD_LENGTH = 8;

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

const GROUPS = 4;
const GROUP_LENGTH = 4;

export function generatePassword(): string {
  const bytes = new Uint8Array(GROUPS * GROUP_LENGTH);
  crypto.getRandomValues(bytes);
  const groups: string[] = [];
  for (let g = 0; g < GROUPS; g++) {
    let group = "";
    for (let i = 0; i < GROUP_LENGTH; i++) {
      group += ALPHABET[bytes[g * GROUP_LENGTH + i]! & 31]!;
    }
    groups.push(group);
  }
  return groups.join("-");
}

export function isAcceptablePassword(password: string): boolean {
  return [...password.normalize("NFKC")].length >= MIN_PASSWORD_LENGTH;
}
