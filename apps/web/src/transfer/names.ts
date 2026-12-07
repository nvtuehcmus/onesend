/**
 * File names arrive from other participants and are never trusted: before a
 * name is used for a download it is stripped of anything that could point
 * outside the download folder or confuse the person reading it. The same goes
 * for the names other devices give themselves.
 */

const MAX_NAME_LENGTH = 200;

// Path separators, characters Windows forbids, and ASCII control characters.
// eslint-disable-next-line no-control-regex -- control characters are exactly what must be removed
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

// Characters that do not show: other control characters, format characters
// (right-to-left overrides used to make "exe.txt" look like "txt.exe",
// zero-width spaces, soft hyphens) and line or paragraph separators. The two
// zero-width joiners stay: emoji sequences and several scripts need them.
const HIDDEN = /(?![‌‍])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

// A UTF-16 surrogate without its pair, which nothing can encode.
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

// Names Windows reserves for devices, with or without an extension.
const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;

/** Text with nothing in it that does not show or cannot be encoded. */
function visible(text: string): string {
  return text.replace(LONE_SURROGATE, "�").normalize("NFC").replace(HIDDEN, "");
}

export function safeFileName(name: string): string {
  let cleaned = visible(name.replace(FORBIDDEN, "_")).trim();
  // Windows drops trailing dots and spaces, and "." / ".." are directories.
  cleaned = cleaned.replace(/[. ]+$/, "");
  if (DEVICE_NAME.test(cleaned)) cleaned = `_${cleaned}`;
  // Measured in characters, not UTF-16 units, so a cut never splits one.
  const characters = Array.from(cleaned);
  if (characters.length > MAX_NAME_LENGTH) {
    const dot = cleaned.lastIndexOf(".");
    let extension: string[] = [];
    if (dot > 0 && Array.from(cleaned.slice(dot)).length <= 16) {
      extension = Array.from(cleaned.slice(dot));
    }
    cleaned = [...characters.slice(0, MAX_NAME_LENGTH - extension.length), ...extension].join("");
  }
  if (cleaned.length > 0) return cleaned;
  return "file";
}

/** A device's name as another device shows it: visible characters only, at most `max` of them. */
export function safeLabel(label: string, max = 80): string {
  const cleaned = visible(label).replace(/\s+/g, " ").trim();
  return Array.from(cleaned).slice(0, max).join("") || "?";
}

/** File types that run code, or open something that does, when opened. Shown with a warning. */
const RISKY_EXTENSIONS = new Set([
  // Windows programs, scripts, installers and shortcuts.
  "appx", "appxbundle", "application", "bat", "chm", "cmd", "com", "cpl", "exe", "gadget", "hta",
  "inf", "ins", "isp", "jse", "js", "lnk", "library-ms", "msc", "msh", "msi", "msix", "msixbundle",
  "msp", "mst", "pif", "ps1", "ps1xml", "psc1", "psm1", "reg", "scf", "scr", "sct",
  "settingcontent-ms", "shb", "shs", "url", "vb", "vbe", "vbs", "ws", "wsc", "wsf", "wsh", "xbap",
  // Disk images, which open as a drive of files.
  "dmg", "img", "iso", "vhd", "vhdx",
  // Office documents that carry macros, and add-ins.
  "docm", "dotm", "one", "potm", "ppam", "ppsm", "pptm", "sldm", "xlam", "xll", "xlsb", "xlsm",
  "xltm",
  // macOS, Linux, Android and Java.
  "apk", "app", "appimage", "command", "deb", "desktop", "jar", "jnlp", "pkg", "rpm", "run",
  "scpt", "sh", "terminal", "workflow",
  // Pages that run script when opened from disk.
  "htm", "html", "mht", "mhtml", "svg", "xht", "xhtml",
]); // prettier-ignore

export function isRiskyFileName(name: string): boolean {
  const cleaned = safeFileName(name);
  const dot = cleaned.lastIndexOf(".");
  return dot >= 0 && RISKY_EXTENSIONS.has(cleaned.slice(dot + 1).toLowerCase());
}
