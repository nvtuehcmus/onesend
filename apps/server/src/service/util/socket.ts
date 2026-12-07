import { ApiErrorCode } from "@onesend/shared/contract";

import { fail } from "../../shared/error";

/** Helpers for the hibernatable WebSockets the service layer's objects hold. */

/**
 * Refuses a request that is not a WebSocket from one of onesend's own pages;
 * null for one that is.
 *
 * A browser names the page that opens a WebSocket in `Origin`, and nothing
 * stops a page of another site from opening one here in its visitors' name.
 * Clients that are not browsers send no `Origin`.
 */
export function refuseForeignSocket(request: Request): Response | null {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response(null, { status: 426 });
  }
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) fail(ApiErrorCode.badRequest);
  return null;
}

/** Close codes a peer reports but that may not be sent back in a close frame. */
const RESERVED_CLOSE_CODES = new Set([1004, 1005, 1006, 1015]);

/**
 * Completes the closing handshake a peer started, echoing its code when that
 * code may be sent, as the WebSocket protocol asks.
 */
export function answerClose(socket: WebSocket, code: number, reason: string): void {
  try {
    if (code >= 1000 && code < 5000 && !RESERVED_CLOSE_CODES.has(code)) {
      socket.close(code, reason);
    } else {
      socket.close();
    }
  } catch {
    // Already closed.
  }
}

/** Sends `text` if the socket still takes messages; a closing socket is skipped. */
export function sendQuietly(socket: WebSocket, text: string): void {
  try {
    socket.send(text);
  } catch {
    // Closing; the page hears the numbers again when it reconnects.
  }
}
