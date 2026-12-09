export const CHECK_ORIGIN = "https://check.onesend.click";

export const CHAT_ORIGIN: string = chatOrigin();

export const VIEW_ORIGIN: string = viewOrigin();

function chatOrigin(): string {
  const set = import.meta.env.VITE_CHAT_ORIGIN as string | undefined;
  if (set !== undefined) return set;
  if (import.meta.env.DEV) return "";
  return "https://chat.onesend.click";
}

function viewOrigin(): string {
  const set = import.meta.env.VITE_VIEW_ORIGIN as string | undefined;
  if (set !== undefined) return set;
  if (import.meta.env.DEV) return "";
  if (typeof location !== "undefined" && location.origin !== "https://onesend.click") return "";
  return "https://view.onesend.click";
}
