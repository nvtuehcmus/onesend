import { sha256, toHex, utf8 } from "../../../shared/protocol";

export async function listDigest(items: readonly string[]): Promise<string> {
  const digest = await sha256(utf8([...items].sort().join("\n")));
  return toHex(digest).slice(0, 32);
}
