import type { CSSProperties } from "react";
import { useEffect, useRef, useState } from "react";

import { cx } from "../../../components/ui";
import { deviceHints } from "../../../lib/device";
import { typeLetters } from "../../../lib/file-kind";
import { useI18n } from "../../../lib/i18n";
import { serveMedia } from "../../../lib/media";
import { deviceBudget } from "../../../transfer";
import type { FileBytes } from "./bytes";
import { Opening } from "./parts";

/** Where the file is played: in a frame that reads it in parts, or here, from memory or the device. */
type Place = { frame: string } | { url: string };

/** With nothing done for this long, the controls over a playing video go. */
const IDLE_MS = 2500;

const SEEK_SECONDS = 5;

/**
 * Plays a video or a sound. One that is on the server plays in a frame whose
 * requests the download worker answers (see `serveMedia`): it starts at once
 * and only what is played is fetched. Without the worker, a file small enough
 * is fetched whole first.
 */
export function PlayerStage({
  bytes,
  local,
  mime,
  kind,
  name,
  still,
  onUnshowable,
  onTooLarge,
  onError,
}: {
  bytes: FileBytes;
  /** The file is on this device. */
  local: boolean;
  mime: string;
  kind: "video" | "audio";
  name: string;
  /** A small picture of it, for as long as it draws none itself. */
  still: string | null;
  /** The browser cannot play it. */
  onUnshowable: () => void;
  onTooLarge: () => void;
  onError: (error: unknown) => void;
}) {
  const { t } = useI18n();
  const [place, setPlace] = useState<Place | null>(null);
  const [percent, setPercent] = useState<number | null>(null);
  // The frame held no player: a worker of an older version answered.
  const [frameless, setFrameless] = useState(false);
  const [media, setMedia] = useState<HTMLVideoElement | null>(null);
  const readError = useRef<{ error: unknown } | null>(null);

  // Told, not followed: a new callback must not open the file again.
  const tell = useRef({ onUnshowable, onTooLarge, onError });
  useEffect(() => {
    tell.current = { onUnshowable, onTooLarge, onError };
  });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let undo: () => void = () => undefined;
    const open = async () => {
      if (!local && !frameless) {
        const served = await serveMedia(bytes, mime, (error) => {
          readError.current = { error };
        });
        if (served && signal.aborted) served.stop();
        else if (served) {
          undo = served.stop;
          setPlace({ frame: served.frame });
        }
        if (served || signal.aborted) return;
      }
      if (!local && bytes.size > deviceBudget(deviceHints())) {
        tell.current.onTooLarge();
        return;
      }
      const blob = await bytes.whole(mime, {
        signal,
        onProgress: (done) => {
          if (!signal.aborted) setPercent(Math.floor((100 * done) / Math.max(1, bytes.size)));
        },
      });
      if (signal.aborted) return;
      const url = URL.createObjectURL(blob);
      undo = () => URL.revokeObjectURL(url);
      setPlace({ url });
    };
    open().catch((error: unknown) => {
      if (!signal.aborted) tell.current.onError(error);
    });
    return () => {
      controller.abort();
      undo();
    };
  }, [bytes, local, mime, frameless]);

  useEffect(() => {
    if (!media) return;
    const failed = () => {
      // Not the file's fault: a part of it did not come.
      if (readError.current) tell.current.onError(readError.current.error);
      else tell.current.onUnshowable();
    };
    if (media.error) failed();
    media.addEventListener("error", failed);
    // Refused when the page may not start sound by itself: it waits for the button.
    media.play().catch(() => undefined);
    return () => {
      media.removeEventListener("error", failed);
      media.pause();
    };
  }, [media]);

  if (place === null) {
    return (
      <div className="viewer-stage">
        <Opening percent={percent} />
      </div>
    );
  }

  const onFrame = (frame: HTMLIFrameElement) => {
    const inside = frame.contentDocument;
    const video = inside?.querySelector("video") ?? null;
    if (!inside || !video) {
      setPlace(null);
      setFrameless(true);
      return;
    }
    inside.documentElement.style.cssText = "height: 100%";
    inside.body.style.cssText = "height: 100%; margin: 0; overflow: hidden";
    video.style.cssText = "display: block; width: 100%; height: 100%; object-fit: contain";
    setMedia(video);
  };

  return (
    <div className="viewer-stage flex-col gap-4">
      <Player kind={kind} name={name} still={still} media={media}>
        {"frame" in place && (
          <iframe
            src={place.frame}
            title={name}
            tabIndex={-1}
            className="player-picture"
            onLoad={(event) => onFrame(event.currentTarget)}
          />
        )}
        {"url" in place && (
          <video ref={setMedia} src={place.url} playsInline className="player-picture" />
        )}
      </Player>
      {"frame" in place && (
        <p className="shrink-0 text-center text-[0.78rem] text-[#b4bdd4]">{t("viewer.streamed")}</p>
      )}
    </div>
  );
}

interface Playing {
  paused: boolean;
  /** It has been asked to play and waits for bytes. */
  waiting: boolean;
  time: number;
  duration: number;
  /** Up to here, from where it is, it can play without waiting. */
  loaded: number;
  muted: boolean;
  /** The picture's width over its height; 0 without a picture, null before it is known. */
  ratio: number | null;
  /** A picture of it has been drawn. On an iPhone, none is before it plays. */
  drawn: boolean;
}

const NOT_PLAYING: Playing = {
  paused: true,
  waiting: false,
  time: 0,
  duration: 0,
  loaded: 0,
  muted: false,
  ratio: null,
  drawn: false,
};

const MEDIA_EVENTS = [
  "durationchange",
  "ended",
  "loadeddata",
  "loadedmetadata",
  "pause",
  "play",
  "playing",
  "progress",
  "resize",
  "seeked",
  "seeking",
  "timeupdate",
  "volumechange",
  "waiting",
] as const;

function playingNow(media: HTMLVideoElement): Playing {
  let loaded = media.currentTime;
  for (let index = 0; index < media.buffered.length; index += 1) {
    const end = media.buffered.end(index);
    if (media.buffered.start(index) <= media.currentTime && end > loaded) loaded = end;
  }
  let duration = 0;
  if (Number.isFinite(media.duration)) duration = media.duration;
  let ratio: number | null = null;
  if (media.readyState >= media.HAVE_METADATA) {
    ratio = 0;
    if (media.videoHeight > 0) ratio = media.videoWidth / media.videoHeight;
  }
  return {
    paused: media.paused,
    waiting: media.seeking || (!media.paused && media.readyState < media.HAVE_FUTURE_DATA),
    time: media.currentTime,
    duration,
    loaded,
    muted: media.muted,
    ratio,
    drawn: media.currentTime > 0 || media.readyState >= media.HAVE_CURRENT_DATA,
  };
}

/** How it plays, and what looks again at once. */
function usePlaying(media: HTMLVideoElement | null): [playing: Playing, look: () => void] {
  const [playing, setPlaying] = useState(NOT_PLAYING);
  useEffect(() => {
    if (!media) return;
    const read = () => setPlaying(playingNow(media));
    read();
    for (const event of MEDIA_EVENTS) media.addEventListener(event, read);
    return () => {
      for (const event of MEDIA_EVENTS) media.removeEventListener(event, read);
    };
  }, [media]);
  const look = () => {
    if (media) setPlaying(playingNow(media));
  };
  return [playing, look];
}

/** "4:38", or "1:04:38" from an hour on. */
function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  const two = (value: number) => String(value).padStart(2, "0");
  const minutes = Math.floor(whole / 60) % 60;
  const hours = Math.floor(whole / 3600);
  if (hours > 0) return `${hours}:${two(minutes)}:${two(whole % 60)}`;
  return `${minutes}:${two(whole % 60)}`;
}

/** Full screen for a video alone, all that an iPhone has. */
interface WebKitVideo {
  webkitEnterFullscreen?: () => void;
}

function Player({
  kind,
  name,
  still,
  media,
  children,
}: {
  kind: "video" | "audio";
  name: string;
  still: string | null;
  media: HTMLVideoElement | null;
  /** The element that plays, or the frame it is in. */
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null);
  const [playing, look] = usePlaying(media);
  const [idle, setIdle] = useState(false);
  const [full, setFull] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Where the mark of the time line is held, until it is let go.
  const [held, setHeld] = useState<number | null>(null);
  const pictured = kind === "video" && playing.ratio !== 0;
  const hidden = pictured && idle && !playing.paused && held === null;
  // A finger that brings the controls back does nothing else.
  const waking = useRef(false);

  const stir = () => {
    setIdle(false);
    if (idleTimer.current) clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), IDLE_MS);
  };
  useEffect(() => {
    // A video that starts by itself may be watched without being touched.
    idleTimer.current = setTimeout(() => setIdle(true), IDLE_MS);
    const onChange = () => setFull(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      if (idleTimer.current) clearTimeout(idleTimer.current);
    };
  }, []);

  const toggle = () => {
    if (!media) return;
    if (media.paused) void media.play().catch(() => undefined);
    else media.pause();
  };
  const seek = (to: number) => {
    if (!media) return;
    media.currentTime = Math.min(playing.duration, Math.max(0, to));
    // Drawn again only later, the time line would be put back for a moment, and Safari would ask to go back there.
    look();
  };
  const toggleFull = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (box.current?.requestFullscreen) {
      void box.current.requestFullscreen().catch(() => undefined);
    } else (media as WebKitVideo | null)?.webkitEnterFullscreen?.();
  };
  const canFill =
    document.fullscreenEnabled === true || (media !== null && "webkitEnterFullscreen" in media);

  // Space and the arrows, wherever in the viewer the focus is.
  const keys = useRef<(event: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    keys.current = (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      // A button with the focus is pressed by it.
      if (event.key === " " && target?.closest("button, a")) return;
      if (event.key === " ") toggle();
      else if (event.key === "ArrowLeft") seek(playing.time - SEEK_SECONDS);
      else if (event.key === "ArrowRight") seek(playing.time + SEEK_SECONDS);
      else return;
      event.preventDefault();
      stir();
    };
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => keys.current(event);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const time = held ?? playing.time;
  const share = (seconds: number) => {
    if (playing.duration === 0) return "0%";
    return `${(100 * Math.min(1, seconds / playing.duration)).toFixed(3)}%`;
  };
  const line = { "--done": share(time), "--loaded": share(Math.max(time, playing.loaded)) };
  let playLabel = t("viewer.pause");
  if (playing.paused) playLabel = t("viewer.play");
  let muteLabel = t("viewer.mute");
  if (playing.muted) muteLabel = t("viewer.unmute");
  let fullLabel = t("viewer.fullScreen");
  if (full) fullLabel = t("viewer.leaveFullScreen");

  return (
    <div
      ref={box}
      data-testid="player"
      data-paused={playing.paused}
      className={cx("player", !pictured && "player-sound")}
      data-idle={hidden}
      style={{ "--ratio": playing.ratio || 16 / 9 } as CSSProperties}
      onPointerMove={stir}
      onPointerDown={(event) => {
        waking.current = hidden && event.pointerType === "touch";
        stir();
      }}
      onClickCapture={(event) => {
        if (waking.current) event.stopPropagation();
        waking.current = false;
      }}
    >
      {children}
      {pictured && still !== null && !playing.drawn && (
        <img src={still} alt="" draggable={false} className="player-picture" />
      )}
      {pictured && (
        // Over the picture: a press plays or stops it, two fill the screen.
        <button
          type="button"
          tabIndex={-1}
          aria-hidden
          className="player-face"
          onClick={toggle}
          onDoubleClick={toggleFull}
        >
          {media !== null && playing.paused && <span className="play-mark play-mark-large" />}
          {(media === null || (playing.waiting && !playing.paused)) && <Opening percent={null} />}
        </button>
      )}
      {!pictured && (
        <div className="px-4 pt-4">
          <p className="mx-auto mb-2 w-fit">
            <span aria-hidden className="type-plate">
              {typeLetters(name)}
            </span>
          </p>
          {kind === "video" && (
            <p className="text-center text-[0.85rem] text-balance">{t("viewer.soundOnly")}</p>
          )}
        </div>
      )}
      <div className="player-bar">
        <input
          type="range"
          className="scrub"
          aria-label={t("viewer.seek")}
          aria-valuetext={clock(time)}
          min={0}
          max={playing.duration || 1}
          step="any"
          value={Math.min(time, playing.duration || 1)}
          disabled={playing.duration === 0}
          style={line as CSSProperties}
          // A key moves it at once; a pointer, when it lets go.
          onPointerDown={() => setHeld(playing.time)}
          onPointerUp={() => {
            if (held !== null) seek(held);
            setHeld(null);
          }}
          onPointerCancel={() => setHeld(null)}
          onChange={(event) => {
            const to = Number(event.target.value);
            if (held === null) seek(to);
            else setHeld(to);
          }}
        />
        <div className="mt-2 flex items-center justify-between gap-4 text-[0.8rem]">
          <div className="flex items-center gap-4">
            <button type="button" className="player-button" aria-label={playLabel} onClick={toggle}>
              <span aria-hidden className="player-glyph" data-paused={playing.paused} />
            </button>
            <span data-testid="player-time" className="font-mono">
              {clock(time)} / {clock(playing.duration)}
            </span>
          </div>
          <div className="flex items-center gap-5">
            <button
              type="button"
              className="player-button caps"
              onClick={() => {
                if (media) media.muted = !media.muted;
              }}
            >
              {muteLabel}
            </button>
            {pictured && canFill && (
              <button type="button" className="player-button caps" onClick={toggleFull}>
                {fullLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
