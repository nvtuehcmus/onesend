const MAX_NAME_LENGTH = 200;

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\u0000-\u001f\u007f]/g;

const HIDDEN = /(?![‌‍])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i;

function visible(text: string): string {
  return text.replace(LONE_SURROGATE, "�").normalize("NFC").replace(HIDDEN, "");
}

export function safeFileName(name: string): string {
  let cleaned = visible(name.replace(FORBIDDEN, "_")).trim();
  cleaned = cleaned.replace(/[. ]+$/, "");
  if (DEVICE_NAME.test(cleaned)) cleaned = `_${cleaned}`;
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

export function safeLabel(label: string, max = 80): string {
  const cleaned = visible(label).replace(/\s+/g, " ").trim();
  return Array.from(cleaned).slice(0, max).join("") || "?";
}

const RISKY_EXTENSIONS = new Set([
  "appx", "appxbundle", "application", "bat", "chm", "cmd", "com", "cpl", "exe", "gadget", "hta",
  "inf", "ins", "isp", "jse", "js", "lnk", "library-ms", "msc", "msh", "msi", "msix", "msixbundle",
  "msp", "mst", "pif", "ps1", "ps1xml", "psc1", "psm1", "reg", "scf", "scr", "sct",
  "settingcontent-ms", "shb", "shs", "url", "vb", "vbe", "vbs", "ws", "wsc", "wsf", "wsh", "xbap",
  "dmg", "img", "iso", "vhd", "vhdx",
  "docm", "dotm", "one", "potm", "ppam", "ppsm", "pptm", "sldm", "xlam", "xll", "xlsb", "xlsm",
  "xltm",
  "apk", "app", "appimage", "command", "deb", "desktop", "jar", "jnlp", "pkg", "rpm", "run",
  "scpt", "sh", "terminal", "workflow",
  "htm", "html", "mht", "mhtml", "svg", "xht", "xhtml",
]); // prettier-ignore

export function isRiskyFileName(name: string): boolean {
  const cleaned = safeFileName(name);
  const dot = cleaned.lastIndexOf(".");
  return dot >= 0 && RISKY_EXTENSIONS.has(cleaned.slice(dot + 1).toLowerCase());
}
