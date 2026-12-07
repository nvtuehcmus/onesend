import type { Translate } from "../../lib/i18n";

const STORAGE_KEY = "onesend.p2pName";

function anyOf(words: string): string {
  const list = words.split(" ");
  return list[Math.floor(Math.random() * list.length)] ?? "";
}

/**
 * What this device is called in P2P mode. A browser does not know its
 * device's name, so one is made up ("Blue Cat") and kept until the person
 * types another.
 */
export function deviceName(t: Translate): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return saved;
  } catch {
    // Storage is blocked: a new name on each visit.
  }
  const name = t("p2p.madeUpName", {
    animal: anyOf(t("p2p.animals")),
    colour: anyOf(t("p2p.colours")),
  });
  saveDeviceName(name);
  return name;
}

export function saveDeviceName(name: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    // It lasts as long as the page.
  }
}
