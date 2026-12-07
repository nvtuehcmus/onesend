import type { SessionEvent as Event, StreamMessage } from "@onesend/shared/contract";
import { EVENTS_SUBPROTOCOL, routes, SessionEvent } from "@onesend/shared/contract";

const PING_MS = 25_000;
const MAX_BACKOFF_MS = 15_000;

export interface Stream {
  /**
   * Puts a message on the stream. While the stream is down a message is
   * dropped; `onOpen` is where to say again whatever must be known after a
   * reconnection.
   */
  send: (message: StreamMessage) => void;
  stop: () => void;
}

/**
 * Listens to a session's event stream. Events are hints ("something
 * changed"), so a missed one costs nothing: `onOpen` fires on every
 * (re)connection and the caller refetches the state then.
 */
export function subscribeEvents(
  code: string,
  ticket: string,
  handlers: { onEvent: (event: Event) => void; onOpen: () => void },
): Stream {
  // A browser cannot set headers on a WebSocket; the ticket rides as a subprotocol.
  return openStream(routes.events(code), [EVENTS_SUBPROTOCOL, ticket], handlers);
}

/** Opens a stream of events from the server, and opens it again when it drops. */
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
      } catch {
        // Not an event; ignore.
      }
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
