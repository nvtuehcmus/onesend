export type CheckMessage =
  { type: "onesend-check"; token: string } | { type: "onesend-check-failed" };

export function tokenFrom(
  event: MessageEvent,
  origin: string,
  frame: Window | null,
): string | null {
  if (event.origin !== origin || frame === null || event.source !== frame) return null;
  const data = event.data as Partial<{ type: unknown; token: unknown }> | null;
  if (data?.type !== "onesend-check" || typeof data.token !== "string") return null;
  if (data.token.length > 0 && data.token.length <= 2048) return data.token;
  return null;
}
