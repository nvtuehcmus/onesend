import type { EntrySecret, SessionHandle } from "../transfer";
import { enterSession } from "../transfer";

import { api } from "./api";
import { withBotCheck } from "./clearance";
import { loadSession, saveSession } from "./store";

/**
 * Enters a session, and has this browser remember it. One that has been in the
 * session comes back as the device it was.
 */
export async function enterHere(code: string, secret: EntrySecret): Promise<SessionHandle> {
  const held = await loadSession(code).catch(() => null);
  const handle = await withBotCheck(() => enterSession(api, code, secret, held?.handle.ticket));
  const back = held?.handle.ticket === handle.ticket;
  await saveSession(handle, back && held.noticeAccepted);
  return handle;
}
