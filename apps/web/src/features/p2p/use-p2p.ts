import { routes } from "@onesend/shared/contract";
import { useEffect, useState } from "react";

import { deviceLabel } from "../../lib/device";
import { openStream } from "../../lib/events";
import type { P2pSnapshot } from "../../transfer";
import { P2p } from "../../transfer";

const SEARCHING: P2pSnapshot = { devices: [], unreachable: 0, connection: null };

/**
 * Looks for devices as `name`, and shares with the one it connects to, for as
 * long as the page is open. `restart` leaves that one and looks again.
 */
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
    // The other devices hear at once that this page is gone, and it looks
    // again if the browser brings it back as it was.
    const onHide = () => created.close();
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) restart();
    };
    // The device may have joined another network while the page was away.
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
