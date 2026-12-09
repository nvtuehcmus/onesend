import type { Translate } from "../../shared/lib/i18n";

const STORAGE_KEY = "onesend.p2pName";

function anyOf(words: string): string {
  const list = words.split(" ");
  return list[Math.floor(Math.random() * list.length)] ?? "";
}

export function deviceName(t: Translate): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) return saved;
  } catch {}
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
  } catch {}
}
