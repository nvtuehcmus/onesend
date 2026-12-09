import { routes } from "@onesend/server/contract";
import { useEffect, useState } from "react";

import type { P2pSnapshot } from "../../modules/transfer";
import { P2p } from "../../modules/transfer";
import { deviceLabel } from "../../shared/lib/device";
import { openStream } from "../../shared/lib/events";

const SEARCHING: P2pSnapshot = { devices: [], unreachable: 0, connection: null };

export function useP2p(name: string | null): {
  p2p: P2p | null;
  snapshot: P2pSnapshot;
  restart: () => void;
} {
  const [p2p, setP2p] = useState<P2p | null>(null);
  const [snapshot, setSnapshot] = useState(SEARCHING);
  const [round, setRound] = useState(0);
  const restart = () => setRound((current) => current + 1);

  useEffect(() => {
    if (name === null || !("RTCPeerConnection" in window)) return;
    let alone = true;
    const created = new P2p({
      name,
      label: deviceLabel(),
      openStream: (onEvent) =>
        openStream(routes.p2pLive(), [], {
          onEvent: (event) => {
            if (event.type === "lan" || event.type === "signal") onEvent(event);
          },
        }),
      onChange: (next) => {
        alone = next.devices.length === 0 && !next.connection;
        setSnapshot(next);
      },
    });
    setP2p(created);
    const onHide = () => created.close();
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) restart();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && alone) restart();
    };
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      document.removeEventListener("visibilitychange", onVisible);
      created.close();
      setSnapshot(SEARCHING);
    };
  }, [name, round]);

  return { p2p, snapshot, restart };
}
