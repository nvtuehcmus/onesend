import { useEffect, useRef, useState } from "react";

import { useI18n } from "../../../lib/i18n";
import { openView, VIEW_SANDBOX } from "../../../view/frame";
import { VIEW_ORIGIN } from "../../../view/origin";
import type { ToView } from "../../../view/protocol";
import type { FileBytes } from "./bytes";
import { Opening } from "./parts";

/**
 * A PDF, drawn by a page of the viewer's own origin in a frame (src/view),
 * which is handed only the bytes it asks for.
 */
export function PdfStage({
  bytes,
  name,
  zoom,
  onZoom,
  onPlace,
  onLeave,
  onUnshowable,
  onError,
}: {
  bytes: FileBytes;
  name: string;
  /** 1 is a page at its usual width. */
  zoom: number;
  onZoom: (zoom: number) => void;
  /** Where in it one is. */
  onPlace: (place: { page: number; pages: number }) => void;
  onLeave: () => void;
  /** It is no PDF, or a damaged one. */
  onUnshowable: () => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useI18n();
  const frame = useRef<HTMLIFrameElement>(null);
  const send = useRef<(message: ToView) => void>(() => undefined);
  const [opened, setOpened] = useState(false);

  // Told, not followed: a new callback must not open the PDF again.
  const tell = useRef({ t, onZoom, onPlace, onLeave, onUnshowable, onError });
  useEffect(() => {
    tell.current = { t, onZoom, onPlace, onLeave, onUnshowable, onError };
  });

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    let pages = 0;
    const words = {
      password: tell.current.t("viewer.password"),
      wrongPassword: tell.current.t("viewer.wrongPassword"),
      open: tell.current.t("viewer.open"),
    };
    const show = () => {
      setOpened(true);
      // So that the keys move its pages, unless something else has been chosen meanwhile.
      const focused = document.activeElement;
      if (!focused || focused instanceof HTMLDialogElement) element.focus();
    };
    const view = openView(
      element,
      bytes,
      { task: "show", words },
      {
        onSaid: (said) => {
          if (said.type === "opened") {
            pages = said.pages;
            show();
            tell.current.onPlace({ page: 1, pages });
          } else if (said.type === "at" && said.page <= pages) {
            tell.current.onPlace({ page: said.page, pages });
          } else if (said.type === "asking") show();
          else if (said.type === "zoom") tell.current.onZoom(said.zoom);
          else if (said.type === "leave") tell.current.onLeave();
          else if (said.type === "unshowable") tell.current.onUnshowable();
        },
        onError: (error) => tell.current.onError(error),
      },
    );
    send.current = view.send;
    return view.close;
  }, [bytes]);

  useEffect(() => send.current({ type: "zoom", zoom }), [zoom]);

  return (
    <div className="relative flex min-h-0 flex-1">
      <iframe
        ref={frame}
        src={`${VIEW_ORIGIN}/`}
        title={name}
        sandbox={VIEW_SANDBOX}
        referrerPolicy="no-referrer"
        className="pdf-frame"
      />
      {!opened && (
        <div className="absolute inset-0 flex">
          <Opening percent={null} />
        </div>
      )}
    </div>
  );
}
