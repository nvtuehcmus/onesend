import type { MouseEvent, PointerEvent } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { FileBytes } from "./bytes";
import { Opening } from "./parts";

export const MAX_ZOOM = 8;

const SWIPE_PX = 48;

const SVG = "image/svg+xml";

async function addressOf(blob: Blob): Promise<{ url: string; revoke: () => void }> {
  if (blob.type === SVG) {
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") resolve(reader.result);
      };
      reader.onerror = () => reject(reader.error ?? new Error("the picture could not be read"));
      reader.readAsDataURL(blob);
    });
    return { url, revoke: () => undefined };
  }
  const url = URL.createObjectURL(blob);
  return { url, revoke: () => URL.revokeObjectURL(url) };
}

export function ImageStage({
  bytes,
  mime,
  name,
  zoom,
  onZoom,
  onSwipe,
  onUnshowable,
  onError,
}: {
  bytes: FileBytes;
  mime: string;
  name: string;
  zoom: number;
  onZoom: (zoom: number) => void;
  onSwipe: ((step: 1 | -1) => void) | null;
  onUnshowable: () => void;
  onError: (error: unknown) => void;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const image = useRef<HTMLImageElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [percent, setPercent] = useState(0);
  const [room, setRoom] = useState<{ width: number; height: number } | null>(null);
  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [pinched, setPinched] = useState(false);
  const held = useRef<{ x: number; y: number; atX: number; atY: number } | null>(null);
  const middle = useRef({ atX: 0.5, atY: 0.5 });
  const drag = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const tell = useRef({ onError });
  useEffect(() => {
    tell.current = { onError };
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let revoke: () => void = () => undefined;
    bytes
      .whole(mime, {
        signal,
        onProgress: (done) => {
          if (!signal.aborted) setPercent(Math.floor((100 * done) / Math.max(1, bytes.size)));
        },
      })
      .then(addressOf)
      .then(
        (address) => {
          if (signal.aborted) {
            address.revoke();
            return;
          }
          revoke = address.revoke;
          setUrl(address.url);
        },
        (error: unknown) => {
          if (!signal.aborted) tell.current.onError(error);
        },
      );
    return () => {
      controller.abort();
      revoke();
    };
  }, [bytes, mime]);

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      setRoom({
        width: element.offsetWidth - 2 * parseFloat(style.paddingLeft),
        height: element.offsetHeight - 2 * parseFloat(style.paddingTop),
      });
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(element);
    return () => watch.disconnect();
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const look = () => setPinched(viewport.scale > 1.02);
    viewport.addEventListener("resize", look);
    return () => viewport.removeEventListener("resize", look);
  }, []);

  const zoomAround = useCallback(
    (next: number, { clientX: x, clientY: y }: { clientX: number; clientY: number }) => {
      const box = image.current?.getBoundingClientRect();
      if (!box) return;
      held.current = { x, y, atX: (x - box.left) / box.width, atY: (y - box.top) / box.height };
      onZoom(Math.min(MAX_ZOOM, Math.max(1, next)));
    },
    [onZoom],
  );

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      zoomAround(zoom * Math.exp(-event.deltaY / 100), event);
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [zoom, zoomAround]);

  const noteMiddle = () => {
    const box = image.current?.getBoundingClientRect();
    const area = stage.current?.getBoundingClientRect();
    if (!box || !area || box.width === 0 || box.height === 0) return;
    middle.current = {
      atX: (area.left + area.width / 2 - box.left) / box.width,
      atY: (area.top + area.height / 2 - box.top) / box.height,
    };
  };

  useLayoutEffect(() => {
    const scroller = stage.current;
    const box = image.current?.getBoundingClientRect();
    const area = scroller?.getBoundingClientRect();
    const point = held.current;
    held.current = null;
    if (!scroller || !box || !area) return;
    const { atX, atY } = point ?? middle.current;
    const x = point?.x ?? area.left + area.width / 2;
    const y = point?.y ?? area.top + area.height / 2;
    scroller.scrollLeft += box.left + atX * box.width - x;
    scroller.scrollTop += box.top + atY * box.height - y;
  }, [zoom]);

  let size: { width: number; height: number } | undefined;
  let fit = 1;
  if (room && natural) {
    fit = Math.min(1, room.width / natural.width, room.height / natural.height);
    size = { width: natural.width * fit * zoom, height: natural.height * fit * zoom };
  }

  const onDoubleClick = (event: MouseEvent) => {
    if (zoom > 1) onZoom(1);
    else zoomAround(Math.max(2, 1 / fit), event);
  };

  const onPointerDown = (event: PointerEvent) => {
    if (event.pointerType === "touch") {
      swipe.current = null;
      if (event.isPrimary && onSwipe && !pinched && zoom === 1) {
        swipe.current = { x: event.clientX, y: event.clientY };
      }
      return;
    }
    const element = stage.current;
    if (!element || event.button !== 0 || zoom === 1) return;
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    drag.current = {
      x: event.clientX,
      y: event.clientY,
      left: element.scrollLeft,
      top: element.scrollTop,
    };
  };

  const onPointerMove = (event: PointerEvent) => {
    const start = drag.current;
    if (!start || !stage.current) return;
    stage.current.scrollLeft = start.left - (event.clientX - start.x);
    stage.current.scrollTop = start.top - (event.clientY - start.y);
  };

  const onPointerUp = (event: PointerEvent) => {
    drag.current = null;
    const start = swipe.current;
    swipe.current = null;
    if (!start || !onSwipe) return;
    const across = event.clientX - start.x;
    if (Math.abs(across) < SWIPE_PX) return;
    if (Math.abs(across) < 2 * Math.abs(event.clientY - start.y)) return;
    if (across < 0) onSwipe(1);
    else onSwipe(-1);
  };

  let touchAction: "auto" | "pan-y pinch-zoom" = "auto";
  if (onSwipe && !pinched && zoom === 1) touchAction = "pan-y pinch-zoom";

  return (
    <div
      ref={stage}
      className="viewer-stage"
      data-zoomed={zoom > 1}
      style={{ touchAction }}
      onScroll={noteMiddle}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        swipe.current = null;
      }}
    >
      {url === null && <Opening percent={percent} />}
      {url !== null && (
        <img
          ref={image}
          src={url}
          alt={name}
          draggable={false}
          className="viewer-image"
          style={size}
          onError={onUnshowable}
          onLoad={(event) => {
            const { naturalWidth, naturalHeight } = event.currentTarget;
            setNatural({ width: naturalWidth || 1000, height: naturalHeight || 1000 });
          }}
        />
      )}
    </div>
  );
}
