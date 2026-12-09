import { PASS_KEY_ALPHABET, PASS_KEY_LENGTH } from "../contract";
import { randomBytes, sha256, toBase64Url, toHex, utf8 } from "../protocol";

function randomCharacters(count: number): string {
  let out = "";
  for (const byte of randomBytes(count)) out += PASS_KEY_ALPHABET[byte & 31];
  return out;
}

export function newPassKey(): string {
  return randomCharacters(PASS_KEY_LENGTH);
}

export async function passKeyHash(normalizedKey: string): Promise<string> {
  return toHex(await sha256(utf8(`onesend/pass-key|${normalizedKey}`)));
}

export function newDeviceToken(): string {
  return `p1.${toBase64Url(randomBytes(32))}`;
}

export async function deviceTokenHash(token: string): Promise<string> {
  return toHex(await sha256(utf8(`onesend/pass-device|${token}`)));
}

export function newOrderReference(): string {
  return `OS${randomCharacters(8)}`;
}
