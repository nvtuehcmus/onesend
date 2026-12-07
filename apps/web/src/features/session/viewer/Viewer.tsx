import type { KeyboardEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import { Button, Icon } from "../../../components/ui";
import { errorText } from "../../../lib/errors";
import type { Preview } from "../../../lib/file-kind";
import { formatBytes } from "../../../lib/format";
import { useI18n } from "../../../lib/i18n";
import type { SessionHandle } from "../../../transfer";
import { PDF_ZOOM } from "../../../view/protocol";
import type { Transfers } from "../transfers";
import type { ReadableFile } from "./bytes";
import { useFileBytes } from "./bytes";
import { ImageStage, MAX_ZOOM } from "./ImageStage";
import { Opening, Slip } from "./parts";
import { PdfStage } from "./PdfStage";
import { PlayerStage } from "./PlayerStage";

export interface ViewerProps {
  file: ReadableFile;
  preview: Preview;
  /** The address of a small picture of it. Null without one. */
  picture: string | null;
  /** The images one can go through from this one, itself included. Empty for other files. */
  images: readonly ReadableFile[];
  handle: SessionHandle;
  transfers: Transfers;
  /** The server has never held what opens the session. */
  sealed: boolean;
  /** Set in a session that ends after this many downloads. */
  burnAfterDownloads: number | null;
  onShow: (file: ReadableFile) => void;
  onDownload: (file: ReadableFile) => void;
  onClose: () => void;
}

/**
 * A file, shown over the page without being saved: a modal dialog as large as
 * the window, the file on the dark desk under a bar of paper.
 */
export function Viewer(props: ViewerProps) {
  const { file, images, onShow } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (!element.open) element.showModal();
    // The dialog itself, not its first button: the arrow keys work at once.
    element.focus();
  }, []);

  const at = images.findIndex((image) => image.entry.id === file.entry.id);
  const before = images[at - 1];
  const after = images[at + 1];
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || at < 0) return;
    if (event.key === "ArrowLeft" && before) onShow(before);
    if (event.key === "ArrowRight" && after) onShow(after);
  };

  return (
    <dialog
      ref={dialog}
      tabIndex={-1}
      aria-label={file.name}
      data-testid="viewer"
      className="viewer"
      onClose={props.onClose}
      onKeyDown={onKeyDown}
    >
      <Shown
        key={file.entry.id}
        {...props}
        place={at}
        before={before}
        after={after}
        onLeave={() => dialog.current?.close()}
      />
    </dialog>
  );
}

/** Why a file is not shown. */
type Failure =
  { reason: "unshowable" } | { reason: "too-large" } | { reason: "error"; error: unknown };

function Shown({
  file,
  preview,
  picture,
  images,
  handle,
  transfers,
  sealed,
  burnAfterDownloads,
  place,
  before,
  after,
  onShow,
  onDownload,
  onLeave,
}: ViewerProps & {
  /** Its place among the images, from zero. */
  place: number;
  before: ReadableFile | undefined;
  after: ReadableFile | undefined;
  onLeave: () => void;
}) {
  const { t, locale } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [zoom, setZoom] = useState(1);
  // Where in a PDF one is, once it is open.
  const [at, setAt] = useState<{ page: number; pages: number } | null>(null);

  const details = [formatBytes(file.meta.size, locale)];
  if (preview.kind === "image" && images.length > 1) {
    details.push(t("viewer.imageOf", { place: place + 1, count: images.length }));
  } else if (preview.kind === "video") details.push(t("viewer.video"));
  else if (preview.kind === "audio") details.push(t("viewer.audio"));
  else if (at && !failure) details.push(t("viewer.pageOf", { ...at }));

  let goTo: ((step: 1 | -1) => void) | null = null;
  if (images.length > 1) {
    goTo = (step) => {
      let next = after;
      if (step === -1) next = before;
      if (next) onShow(next);
    };
  }

  const download = (
    <Button variant="secondary" size="sm" onClick={() => onDownload(file)}>
      <Icon name="down" className="size-3.5" /> {t("files.download")}
    </Button>
  );

  let stage: ReactNode;
  if (failure) {
    stage = (
      <Failed
        failure={failure}
        download={download}
        onRetry={() => {
          setFailure(null);
          setAttempt(attempt + 1);
        }}
      />
    );
  } else {
    stage = (
      <Stage
        key={attempt}
        file={file}
        preview={preview}
        picture={picture}
        handle={handle}
        transfers={transfers}
        sealed={sealed}
        zoom={zoom}
        onZoom={setZoom}
        onSwipe={goTo}
        onPlace={setAt}
        onLeave={onLeave}
        onFailure={setFailure}
      />
    );
  }

  let zooms: { min: number; max: number } | null = null;
  if (preview.kind === "image") zooms = { min: 1, max: MAX_ZOOM };
  else if (preview.kind === "pdf") zooms = PDF_ZOOM;
  return (
    <>
      <div className="viewer-bar">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-2.5 sm:px-6">
          <div className="min-w-0">
            <p className="truncate font-semibold" title={file.name}>
              {file.name}
            </p>
            <p className="font-mono text-[0.74rem] text-ink-3">{details.join(" · ")}</p>
          </div>
          <div className="flex items-center gap-1.5">
            {zooms && !failure && <ZoomButtons {...zooms} zoom={zoom} onZoom={setZoom} />}
            {download}
            <Button variant="ghost" size="sm" onClick={onLeave} aria-label={t("common.close")}>
              <Icon name="close" /> <span className="hidden sm:inline">{t("common.close")}</span>
            </Button>
          </div>
        </div>
        {burnAfterDownloads !== null && !file.entry.mine && (
          <p className="border-t border-manila-ink/30 bg-manila px-4 py-1.5 text-[0.8rem] text-manila-ink sm:px-6">
            {t("viewer.burn", { count: burnAfterDownloads })}
          </p>
        )}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {stage}
        {before && (
          <button
            type="button"
            aria-label={t("viewer.before")}
            className="viewer-arrow left-3 sm:left-5"
            onClick={() => onShow(before)}
          >
            <Icon name="forward" className="size-5 rotate-180" />
          </button>
        )}
        {after && (
          <button
            type="button"
            aria-label={t("viewer.after")}
            className="viewer-arrow right-3 sm:right-5"
            onClick={() => onShow(after)}
          >
            <Icon name="forward" className="size-5" />
          </button>
        )}
      </div>
    </>
  );
}

/** Opens the file and hands it to what shows its kind. */
function Stage({
  file,
  preview,
  picture,
  handle,
  transfers,
  sealed,
  zoom,
  onZoom,
  onSwipe,
  onPlace,
  onLeave,
  onFailure,
}: {
  file: ReadableFile;
  preview: Preview;
  picture: string | null;
  handle: SessionHandle;
  transfers: Transfers;
  sealed: boolean;
  zoom: number;
  onZoom: (zoom: number) => void;
  onSwipe: ((step: 1 | -1) => void) | null;
  onPlace: (place: { page: number; pages: number }) => void;
  onLeave: () => void;
  onFailure: (failure: Failure) => void;
}) {
  const { t } = useI18n();
  const opening = useFileBytes(file, handle, transfers);
  const onError = (error: unknown) => onFailure({ reason: "error", error });
  const onUnshowable = () => onFailure({ reason: "unshowable" });
  const failed = opening.phase === "failed";
  let error: unknown = null;
  if (opening.phase === "failed") error = opening.error;
  useEffect(() => {
    if (failed) onFailure({ reason: "error", error });
  }, [failed, error, onFailure]);

  if (opening.phase !== "open") {
    return (
      <div className="viewer-stage">
        <Opening percent={null} />
      </div>
    );
  }
  const { bytes, local } = opening;
  if (preview.kind === "image") {
    let caption = t("viewer.here");
    if (sealed) caption = t("viewer.hereSealed");
    return (
      <>
        <ImageStage
          bytes={bytes}
          mime={preview.mime}
          name={file.name}
          zoom={zoom}
          onZoom={onZoom}
          onSwipe={onSwipe}
          onUnshowable={onUnshowable}
          onError={onError}
        />
        <p className="shrink-0 px-4 pb-4 text-center text-[0.78rem] text-[#b4bdd4]">{caption}</p>
      </>
    );
  }
  if (preview.kind === "pdf") {
    return (
      <PdfStage
        bytes={bytes}
        name={file.name}
        zoom={zoom}
        onZoom={onZoom}
        onPlace={onPlace}
        onLeave={onLeave}
        onUnshowable={onUnshowable}
        onError={onError}
      />
    );
  }
  return (
    <PlayerStage
      bytes={bytes}
      local={local}
      mime={preview.mime}
      kind={preview.kind}
      name={file.name}
      still={picture}
      onUnshowable={onUnshowable}
      onTooLarge={() => onFailure({ reason: "too-large" })}
      onError={onError}
    />
  );
}

function Failed({
  failure,
  download,
  onRetry,
}: {
  failure: Failure;
  download: ReactNode;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  let text = t("viewer.unshowable");
  if (failure.reason === "too-large") text = t("viewer.tooLarge");
  let actions = download;
  if (failure.reason === "error") {
    text = errorText(t, failure.error);
    actions = (
      <>
        <Button size="sm" onClick={onRetry}>
          {t("common.retry")}
        </Button>
        {download}
      </>
    );
  }
  return (
    <div className="viewer-stage">
      <Slip actions={actions}>{text}</Slip>
    </div>
  );
}

const ZOOM_STEP = 1.25;

function ZoomButtons({
  min,
  max,
  zoom,
  onZoom,
}: {
  min: number;
  max: number;
  zoom: number;
  onZoom: (zoom: number) => void;
}) {
  const { t } = useI18n();
  const button = "grid size-8 cursor-pointer place-items-center disabled:opacity-40";
  return (
    <span className="mr-1 hidden items-center border-[1.5px] border-ink sm:inline-flex">
      <button
        type="button"
        aria-label={t("viewer.zoomOut")}
        className={button}
        disabled={zoom <= min}
        onClick={() => onZoom(Math.max(min, zoom / ZOOM_STEP))}
      >
        −
      </button>
      <button
        type="button"
        aria-label={t("viewer.zoomReset")}
        className="h-8 min-w-[3.4rem] cursor-pointer border-x-[1.5px] border-ink px-2 font-mono text-[0.74rem]"
        onClick={() => onZoom(1)}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        aria-label={t("viewer.zoomIn")}
        className={button}
        disabled={zoom >= max}
        onClick={() => onZoom(Math.min(max, zoom * ZOOM_STEP))}
      >
        +
      </button>
    </span>
  );
}
