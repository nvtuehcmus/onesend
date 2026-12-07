import { useEffect } from "react";

/** Keeps the screen on while the page shows: a phone that goes to sleep drops its connections. */
export function useWakeLock(): void {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let done = false;
    const take = () => {
      if (document.visibilityState !== "visible" || !("wakeLock" in navigator)) return;
      navigator.wakeLock.request("screen").then(
        (taken) => {
          lock = taken;
          if (done) void taken.release();
        },
        // Refused, as on a low battery: the screen goes off as usual.
        () => undefined,
      );
    };
    take();
    // The browser takes it back whenever the page is hidden.
    document.addEventListener("visibilitychange", take);
    return () => {
      done = true;
      document.removeEventListener("visibilitychange", take);
      void lock?.release();
    };
  }, []);
}
