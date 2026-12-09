import { useEffect, useMemo, useRef, useState } from "react";

import type { ServerNoteStatus, SessionHandle } from "../../../modules/transfer";
import { ServerNote } from "../../../modules/transfer";
import { api } from "../../../shared/lib/api";
import type { StreamTap } from "../use-session";

export function useServerNote(handle: SessionHandle): {
  note: ServerNote | null;
  status: ServerNoteStatus;
  tap: StreamTap;
} {
  const noteRef = useRef<ServerNote | null>(null);
  const [note, setNote] = useState<ServerNote | null>(null);
  const [status, setStatus] = useState<ServerNoteStatus>("loading");

  useEffect(() => {
    const created = new ServerNote({
      api,
      code: handle.code,
      ticket: handle.ticket,
      sessionKey: handle.sessionKey,
      onStatus: setStatus,
    });
    noteRef.current = created;
    setNote(created);
    setStatus(created.status);
    created.refresh();

    const flush = () => created.flush();
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
      created.dispose();
      if (noteRef.current === created) noteRef.current = null;
    };
  }, [handle]);

  const tap = useMemo<StreamTap>(
    () => ({
      onEvent: (event) => {
        if (event.type === "note") noteRef.current?.handleEvent(event);
      },
      onOpen: () => noteRef.current?.refresh(),
      onView: (view) => {
        const current = noteRef.current;
        if (!current) return;
        const mayEdit = view.role === "owner" || view.membersEdit;
        if (current.status === "locked") current.refresh();
        else if (current.status === "refused" && mayEdit) current.refresh();
        else current.noteLast(view.noteLast);
      },
    }),
    [],
  );

  return { note, status, tap };
}
