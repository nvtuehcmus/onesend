/**
 * Where the chat runs: an origin of its own (apps/chat), which the app shows
 * in a frame. The chat is somebody else's script, and it runs there and
 * nowhere on the app's origin, so it reaches nothing the app holds. An
 * instance on another domain sets VITE_CHAT_ORIGIN when it builds; empty,
 * there is no chat. In development there is none unless it is set.
 */
export const CHAT_ORIGIN: string = chosen();

function chosen(): string {
  const set = import.meta.env.VITE_CHAT_ORIGIN as string | undefined;
  if (set !== undefined) return set;
  if (import.meta.env.DEV) return "";
  return "https://chat.onesend.click";
}
