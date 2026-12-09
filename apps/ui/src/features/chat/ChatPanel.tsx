import { useEffect, useRef, useState } from "react";

import { CHAT_ORIGIN } from "../../config/origins";
import { CHAT_CLOSED, CHAT_OPEN, CHAT_OPENED } from "../../modules/chat";
import { useI18n } from "../../shared/lib/i18n";
import { RunningDog } from "./Dog";
import { LABELS } from "./talk";

const LATE_MS = 15_000;

const SMALL = "(max-width: 479px), (max-height: 34rem)";

const SANDBOX =
  "allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox";

export function ChatPanel({
  id,
  open,
  onClose,
}: {
  id: string;
  open: boolean;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const labels = LABELS[locale];
  const panel = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [there, setThere] = useState(false);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    const hear = ({ origin, source, data }: MessageEvent<unknown>) => {
      if (origin !== CHAT_ORIGIN || source !== frame.current?.contentWindow) return;
      if (data === CHAT_OPENED) setThere(true);
      if (data === CHAT_CLOSED) onClose();
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    if (there) {
      frame.current?.contentWindow?.postMessage(CHAT_OPEN, CHAT_ORIGIN);
      frame.current?.focus();
      return;
    }
    const late = setTimeout(() => setLost(true), LATE_MS);
    return () => {
      clearTimeout(late);
      setLost(false);
    };
  }, [open, there]);

  useEffect(() => {
    const seen = window.visualViewport;
    if (!open || !seen) return;
    const top = window.scrollY;
    const fit = () => {
      panel.current?.style.setProperty("--chat-top", `${seen.offsetTop}px`);
      panel.current?.style.setProperty("--chat-height", `${seen.height}px`);
    };
    fit();
    seen.addEventListener("resize", fit);
    seen.addEventListener("scroll", fit);
    return () => {
      seen.removeEventListener("resize", fit);
      seen.removeEventListener("scroll", fit);
      if (window.matchMedia(SMALL).matches) window.scrollTo(0, top);
    };
  }, [open]);

  let state = labels.coming;
  if (lost) state = labels.lost;

  return (
    <div ref={panel} id={id} role="dialog" aria-label={labels.chat} className="chat-panel">
      {(open || there) && (
        <iframe
          ref={frame}
          src={`${CHAT_ORIGIN}/`}
          title={labels.chat}
          sandbox={SANDBOX}
          allow="clipboard-write"
          referrerPolicy="no-referrer"
          className="chat-frame"
        />
      )}
      {!there && (
        <div className="chat-wait">
          {!lost && <RunningDog />}
          <p role="status">{state}</p>
          <button type="button" className="chat-close" aria-label={labels.close} onClick={onClose}>
            <svg aria-hidden viewBox="0 0 10 10">
              <path d="M1 1L9 9M9 1L1 9" />
            </svg>
          </button>
        </div>
      )}
    </div>
  );
}
