import { sha256, toHex, utf8 } from "@onesend/shared/protocol";

/**
 * A short digest of a list of strings that does not depend on their order:
 * the same list always gives the same 32 hexadecimal characters.
 */
export async function listDigest(items: readonly string[]): Promise<string> {
  const digest = await sha256(utf8([...items].sort().join("\n")));
  return toHex(digest).slice(0, 32);
}
