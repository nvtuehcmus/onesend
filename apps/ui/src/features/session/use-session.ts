import type {
  LanEvent,
  NoteEvent,
  SessionView,
  SignalEvent,
  StreamMessage,
} from "@onesend/server/contract";
import { ApiErrorCode } from "@onesend/server/contract";
import type { FileMeta } from "@onesend/server/protocol";
import { deriveMetaKey, fromBase64Url, fromHex, openFileMeta } from "@onesend/server/protocol";
import { useCallback, useEffect, useRef, useState } from "react";

import type { SessionHandle } from "../../modules/transfer";
import { isRiskyFileName, safeFileName } from "../../modules/transfer";
import { api } from "../../shared/lib/api";
import { isApiError } from "../../shared/lib/errors";
import { subscribeEvents } from "../../shared/lib/events";
import { paced } from "../../shared/lib/pace";
import type { OpenedFile } from "./transfers";

export type SessionState =
  | { phase: "loading" }
  | { phase: "ready"; view: SessionView; files: OpenedFile[] }
  | { phase: "locked" }
  | { phase: "outside" }
  | { phase: "ended" }
  | { phase: "error"; error: unknown };

const POLL_MS = 20_000;

const NOTICE_MS = 400;

export interface StreamTap {
  onEvent?: (event: LanEvent | SignalEvent | NoteEvent) => void;
  onOpen?: () => void;
  setSend?: (send: ((message: StreamMessage) => void) | null) => void;
  onView?: (view: SessionView) => void;
}

export function useSessionView(
  handle: SessionHandle,
  taps: readonly StreamTap[],
): {
  state: SessionState;
  refresh: () => void;
} {
  const [state, setState] = useState<SessionState>({ phase: "loading" });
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
