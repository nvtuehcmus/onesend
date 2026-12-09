import type { StreamMessage } from "@onesend/server/contract";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import type { LanSnapshot, SessionHandle } from "../../../modules/transfer";
import { LanSession } from "../../../modules/transfer";
import { deviceLabel } from "../../../shared/lib/device";
import type { StreamTap } from "../use-session";

const EMPTY: LanSnapshot = {
  enabled: false,
  self: null,
  inView: 0,
  peers: [],
  outgoing: [],
  incoming: [],
};

export function useLan(handle: SessionHandle): {
  lan: LanSession | null;
  snapshot: LanSnapshot;
  tap: StreamTap;
} {
  const sendRef = useRef<((message: StreamMessage) => void) | null>(null);
  const lanRef = useRef<LanSession | null>(null);
  const listeners = useRef(new Set<() => void>());
  const [lan, setLan] = useState<LanSession | null>(null);

  useEffect(() => {
    const created = new LanSession({
      sessionKey: handle.sessionKey,
      label: deviceLabel(),
      send: (message) => sendRef.current?.(message),
      onChange: () => {
        for (const listener of listeners.current) listener();
      },
    });
    lanRef.current = created;
    setLan(created);
    return () => {
      created.dispose();
      if (lanRef.current === created) lanRef.current = null;
    };
  }, [handle]);

  const subscribe = useCallback((listener: () => void) => {
    listeners.current.add(listener);
    return () => listeners.current.delete(listener);
  }, []);
  const snapshot = useSyncExternalStore(subscribe, () => lanRef.current?.getSnapshot() ?? EMPTY);

  const tap = useMemo<StreamTap>(
    () => ({
      onEvent: (event) => {
        if (event.type === "lan" || event.type === "signal") lanRef.current?.handleEvent(event);
      },
      onOpen: () => lanRef.current?.resync(),
      setSend: (send) => {
        sendRef.current = send;
      },
    }),
    [],
  );

  return { lan, snapshot, tap };
}
