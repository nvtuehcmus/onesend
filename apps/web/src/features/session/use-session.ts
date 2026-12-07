import { ApiErrorCode } from "@onesend/shared/contract";
import type {
  LanEvent,
  NoteEvent,
  SessionView,
  SignalEvent,
  StreamMessage,
} from "@onesend/shared/contract";
import type { FileMeta } from "@onesend/shared/protocol";
import { deriveMetaKey, fromBase64Url, fromHex, openFileMeta } from "@onesend/shared/protocol";
import type { SessionHandle } from "../../transfer";
import { isRiskyFileName, safeFileName } from "../../transfer";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../../lib/api";
import { isApiError } from "../../lib/errors";
import { subscribeEvents } from "../../lib/events";
import { paced } from "../../lib/pace";
import type { OpenedFile } from "./transfers";

export type SessionState =
  | { phase: "loading" }
  | { phase: "ready"; view: SessionView; files: OpenedFile[] }
  /** The owner disabled the session; this device is a member. */
  | { phase: "locked" }
  /** The owner has set a password since this device entered: it has to enter again. */
  | { phase: "outside" }
  /** The session expired or was destroyed, or this device is no longer in it. */
  | { phase: "ended" }
  | { phase: "error"; error: unknown };

/** Fallback refresh, in case the event stream is blocked by a proxy. */
const POLL_MS = 20_000;

/** The server's notices come in bursts, several for every file sent: those this close together share a refresh. */
const NOTICE_MS = 400;

/** What a part of the page (the local-network view, the note) needs from the event stream. */
export interface StreamTap {
  /** An event of the stream that is not a notice. */
  onEvent?: (event: LanEvent | SignalEvent | NoteEvent) => void;
  /** The stream (re)connected. */
  onOpen?: () => void;
  /** Receives the stream's `send` while it is up, null after. */
  setSend?: (send: ((message: StreamMessage) => void) | null) => void;
  /** A fresh view of the session was read. */
  onView?: (view: SessionView) => void;
}

/**
 * Keeps the state of a session current: fetches it, opens the sealed metadata
 * of its files, and refetches whenever the server says something changed.
 * The stream's other events go to the `taps`.
 */
export function useSessionView(
  handle: SessionHandle,
  taps: readonly StreamTap[],
): {
  state: SessionState;
  refresh: () => void;
} {
  const [state, setState] = useState<SessionState>({ phase: "loading" });
  // Metadata is opened once per file; a sealed record never changes.
  const metas = useRef(new Map<string, FileMeta | null>());
  const generation = useRef(0);
  const tapsRef = useRef(taps);
  tapsRef.current = taps;

  const refresh = useCallback(() => {
    const mine = ++generation.current;
    void (async () => {
      try {
        const view = await api.view(handle.code, handle.ticket);
        const metaKey = await deriveMetaKey(handle.sessionKey);
        const files: OpenedFile[] = [];
        for (const entry of view.files) {
          let meta = metas.current.get(entry.id);
          if (meta === undefined) {
            try {
              meta = await openFileMeta(metaKey, fromHex(entry.id), fromBase64Url(entry.meta));
            } catch {
              meta = null;
            }
            metas.current.set(entry.id, meta);
          }
          let name = entry.id.slice(0, 8);
          let risky = false;
          if (meta) {
            name = safeFileName(meta.name);
            risky = isRiskyFileName(meta.name);
          }
          files.push({ entry, meta, name, risky });
        }
        // A slower, older request must not overwrite a newer answer.
        if (mine !== generation.current) return;
        setState({ phase: "ready", view, files });
        for (const tap of tapsRef.current) tap.onView?.(view);
      } catch (error) {
        if (mine !== generation.current) return;
        if (isApiError(error, ApiErrorCode.ticketInvalid)) setState({ phase: "ended" });
        else if (isApiError(error, ApiErrorCode.sessionLocked)) setState({ phase: "locked" });
        else if (isApiError(error, ApiErrorCode.enterAgain)) setState({ phase: "outside" });
        else
          setState((previous) => {
            // Someone may be typing the password by now.
            if (previous.phase === "ready" || previous.phase === "outside") return previous;
            return { phase: "error", error };
          });
      }
    })();
  }, [handle]);

  useEffect(() => {
    metas.current = new Map();
    refresh();
    const timer = setInterval(refresh, POLL_MS);
    return () => {
      generation.current += 1;
      clearInterval(timer);
    };
  }, [handle, refresh]);

  // The server lets a device that is outside hear nothing.
  const outside = state.phase === "outside";
  useEffect(() => {
    if (outside) return;
    const notices = paced(refresh, NOTICE_MS);
    const stream = subscribeEvents(handle.code, handle.ticket, {
      onOpen: () => {
        refresh();
        for (const tap of tapsRef.current) tap.onOpen?.();
      },
      onEvent: (event) => {
        if (event.type === "lan" || event.type === "signal" || event.type === "note") {
          for (const tap of tapsRef.current) tap.onEvent?.(event);
        } else if (event.type === "destroyed") {
          setState({ phase: "ended" });
        } else {
          notices.call();
        }
      },
    });
    for (const tap of tapsRef.current) tap.setSend?.(stream.send);
    return () => {
      for (const tap of tapsRef.current) tap.setSend?.(null);
      notices.stop();
      stream.stop();
    };
  }, [handle, refresh, outside]);

  return { state, refresh };
}

/** The current time, updated on an interval, for countdowns. */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
