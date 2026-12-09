import { ApiErrorCode, StreamMessage } from "../contract";
import { fail } from "../error";

export function refuseForeignSocket(request: Request): Response | null {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response(null, { status: 426 });
  }
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== new URL(request.url).origin) fail(ApiErrorCode.badRequest);
  return null;
}

export function readStreamMessage(message: string | ArrayBuffer): StreamMessage | null {
  if (typeof message !== "string" || message.length > 32 * 1024) return null;
  try {
    return StreamMessage.parse(JSON.parse(message));
  } catch {
    return null;
  }
}

const RESERVED_CLOSE_CODES = new Set([1004, 1005, 1006, 1015]);

export function answerClose(socket: WebSocket, code: number, reason: string): void {
  if (code >= 1000 && code < 5000 && !RESERVED_CLOSE_CODES.has(code)) {
    closeQuietly(socket, code, reason);
  } else {
    closeQuietly(socket);
  }
}

export function closeQuietly(socket: WebSocket, code?: number, reason?: string): void {
  try {
    socket.close(code, reason);
  } catch {}
}

export function sendQuietly(socket: WebSocket, text: string): void {
  try {
    socket.send(text);
  } catch {}
}
