import type { SessionEvent as Event, StreamMessage } from "@onesend/server/contract";
import { EVENTS_SUBPROTOCOL, routes, SessionEvent } from "@onesend/server/contract";

const PING_MS = 25_000;
const MAX_BACKOFF_MS = 15_000;

export interface Stream {
  send: (message: StreamMessage) => void;
  stop: () => void;
}

export function subscribeEvents(
  code: string,
  ticket: string,
  handlers: { onEvent: (event: Event) => void; onOpen: () => void },
): Stream {
  return openStream(routes.events(code), [EVENTS_SUBPROTOCOL, ticket], handlers);
}

export function openStream(
  path: string,
  protocols: string[],
  handlers: { onEvent: (event: Event) => void; onOpen?: () => void },
): Stream {
  let socket: WebSocket | null = null;
  let stopped = false;
  let attempt = 0;
  let pingTimer: ReturnType<typeof setInterval> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  const connect = (): void => {
    if (stopped) return;
    socket = new WebSocket(`${window.location.origin.replace(/^http/, "ws")}${path}`, protocols);
    socket.onopen = () => {
      attempt = 0;
      handlers.onOpen?.();
      pingTimer = setInterval(() => socket?.send("ping"), PING_MS);
    };
    socket.onmessage = (message) => {
      if (typeof message.data !== "string" || message.data === "pong") return;
      try {
        const parsed = SessionEvent.safeParse(JSON.parse(message.data));
        if (parsed.success) handlers.onEvent(parsed.data);
      } catch {}
    };
    socket.onclose = () => {
      clearInterval(pingTimer);
      if (stopped) return;
      attempt += 1;
      retryTimer = setTimeout(connect, Math.min(MAX_BACKOFF_MS, 500 * 2 ** attempt));
    };
  };
  connect();

  return {
    stop: () => {
      stopped = true;
      clearInterval(pingTimer);
      clearTimeout(retryTimer);
      socket?.close();
    },
    send: (message) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
  };
}
