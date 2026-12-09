import type { ReactNode } from "react";
import { useEffect, useRef } from "react";

import { Button, cx, Icon, Progress } from "../../shared/components/ui";
import { fileKind, typeLetters } from "../../shared/lib/file-kind";
import { formatBytes, percent } from "../../shared/lib/format";
import { useI18n } from "../../shared/lib/i18n";
import { HalfSentNote, PickAgain, SelectionBar } from "./parts";
import type { HalfSent, OpenedFile } from "./transfers";

export interface FileListProps {
  files: readonly OpenedFile[];
  inSession: number;
  pictures: ReadonlyMap<string, string>;
  onNear: (fileId: string) => void;
  nearby: ReadonlySet<string | null>;
  halfSent: ReadonlyMap<string, HalfSent>;
  canView: (file: OpenedFile) => boolean;
  canDelete: (file: OpenedFile) => boolean;
  ticked: ReadonlySet<string>;
  deleting: boolean;
  onTicked: (ids: ReadonlySet<string>) => void;
  onDeleteTicked: () => void;
  onView: (file: OpenedFile) => void;
  onDownload: (file: OpenedFile) => void;
  onDelete: (file: OpenedFile) => void;
  onPickAgain: (fileId: string, picked: File) => void;
  onReopen: (fileId: string) => void;
}

function withId(ids: ReadonlySet<string>, id: string, present: boolean): ReadonlySet<string> {
  const next = new Set(ids);
  if (present) next.add(id);
  else next.delete(id);
  return next;
}

export function FileList(props: FileListProps) {
  const { files, ticked, canDelete } = props;
  const { t, locale } = useI18n();
  if (files.length === 0) {
    return <p className="border-t border-rule py-4 text-[0.9rem] text-ink-3">{t("items.empty")}</p>;
  }
  const total = files.reduce((sum, file) => sum + (file.meta?.size ?? 0), 0);
  const deletable = files.filter(canDelete);
  const picking = deletable.length >= 2;
  const picked = deletable.filter((file) => ticked.has(file.entry.id));
  return (
    <div>
      <div className="flex items-baseline justify-between gap-4 pb-2">
        <p className="caps text-ink-2">{t("files.count", { count: files.length })}</p>
        <p className="font-mono text-[0.8rem] text-ink-3">{formatBytes(total, locale)}</p>
      </div>
      {picking && (
        <SelectionBar
          total={deletable.length}
          ticked={picked.length}
          everything={picked.length === props.inSession}
          busy={props.deleting}
          onTickAll={(checked) => {
            if (checked) props.onTicked(new Set(deletable.map((file) => file.entry.id)));
            else props.onTicked(new Set());
          }}
          onDelete={props.onDeleteTicked}
        />
      )}
      <ul className={cx(!picking && "border-t border-rule")}>
        {files.map((file) => {
          const { id } = file.entry;
          let tick: Tick | null = null;
          if (picking && canDelete(file)) {
            tick = {
              checked: ticked.has(id),
              onTick: (checked) => props.onTicked(withId(ticked, id, checked)),
            };
          }
          let onView: (() => void) | null = null;
          if (props.canView(file)) onView = () => props.onView(file);
          let onDelete: (() => void) | null = null;
          if (canDelete(file)) onDelete = () => props.onDelete(file);
          return (
            <FileItem
              key={id}
              file={file}
              picture={props.pictures.get(id) ?? null}
              onNear={props.onNear}
              nearby={props.nearby.has(id)}
              ticks={picking}
              tick={tick}
              halfSent={props.halfSent.get(id) ?? null}
              onView={onView}
              onDownload={() => props.onDownload(file)}
              onDelete={onDelete}
              onPickAgain={(again) => props.onPickAgain(id, again)}
              onReopen={() => props.onReopen(id)}
            />
          );
        })}
      </ul>
    </div>
  );
}

interface Tick {
  checked: boolean;
  onTick: (checked: boolean) => void;
}

const NEAR = "300px";

const KIND_TEXT = {
  image: "files.kind.image",
  pdf: "files.kind.pdf",
  video: "files.kind.video",
  audio: "files.kind.audio",
} as const;

function FileItem({
  file,
  picture,
  onNear,
  nearby,
  ticks,
  tick,
  halfSent,
  onView,
  onDownload,
  onDelete,
  onPickAgain,
  onReopen,
}: {
  file: OpenedFile;
  picture: string | null;
  onNear: (fileId: string) => void;
  nearby: boolean;
  ticks: boolean;
  tick: Tick | null;
  halfSent: HalfSent | null;
  onView: (() => void) | null;
  onDownload: () => void;
  onDelete: (() => void) | null;
  onPickAgain: (picked: File) => void;
  onReopen: () => void;
}) {
  const { t, locale } = useI18n();
  const { entry, meta } = file;
  const row = useRef<HTMLLIElement>(null);
  const missing = entry.thumb === true && picture === null;
  useEffect(() => {
    if (!missing || !row.current) return;
    const observer = new IntersectionObserver(
      (seen) => {
        if (!seen.some(({ isIntersecting }) => isIntersecting)) return;
        observer.disconnect();
        onNear(entry.id);
      },
      { rootMargin: NEAR },
    );
    observer.observe(row.current);
    return () => observer.disconnect();
  }, [missing, onNear, entry.id]);
  const uploading = entry.state === "uploading";
  const kind = fileKind(file.name);
  let columns = "grid-cols-[60px_minmax(0,1fr)] sm:grid-cols-[60px_minmax(0,1fr)_auto]";
  let actionsColumn = "col-start-2 sm:col-start-3";
  if (ticks) {
    columns = "grid-cols-[1.2rem_60px_minmax(0,1fr)] sm:grid-cols-[1.2rem_60px_minmax(0,1fr)_auto]";
    actionsColumn = "col-start-3 sm:col-start-4";
  }
  let shownName = t("files.unreadable");
  if (meta) shownName = file.name;

  const details: string[] = [];
  if (meta) {
    details.push(formatBytes(meta.size, locale));
    if (kind !== "other") details.push(t(KIND_TEXT[kind]));
  }
  const stored = Math.round(percent(entry.committed, entry.chunks));
  let progressState: "moving" | "idle" = "moving";
  if (halfSent?.checking) {
    progressState = "idle";
    const checked = Math.round(percent(halfSent.checked, halfSent.toCheck));
    details.push(t("files.checking", { percent: checked }));
  } else if (halfSent) {
    progressState = "idle";
    details.push(t("files.halfSent", { percent: stored }));
  } else if (uploading && entry.mine) {
    details.push(t("files.uploading", { percent: stored }));
  } else if (uploading) {
    details.push(t("files.receiving"));
  }

  return (
    <li
      ref={row}
      data-testid="file-row"
      data-nearby={nearby}
      className={cx(
        "grid items-center gap-x-3 gap-y-2.5 border-b border-rule py-3 sm:gap-x-4",
        columns,
      )}
    >
      {ticks && (
        <span className="row-span-2 flex self-start pt-5 sm:row-span-1 sm:self-center sm:pt-0">
          {tick && (
            <input
              type="checkbox"
              data-testid="file-tick"
              className="tick mt-0"
              checked={tick.checked}
              aria-label={t("files.pick", { name: file.name })}
              onChange={(event) => tick.onTick(event.target.checked)}
            />
          )}
        </span>
      )}
      <Picture name={file.name} picture={picture} playable={kind === "video"} onView={onView} />
      <div className="min-w-0">
        <p className="truncate font-medium" title={file.name}>
          {shownName}
        </p>
        <p className="mt-0.5 font-mono text-[0.76rem] text-ink-3">{details.join(" · ")}</p>
        {file.risky && (
          <p className="mt-1 flex items-center gap-1.5 text-[0.8rem] text-manila-ink">
            <Icon name="warning" className="size-3.5" /> {t("files.risky")}
          </p>
        )}
        {uploading && (
          <div className="mt-2">
            <Progress value={percent(entry.committed, entry.chunks)} state={progressState} />
          </div>
        )}
        {halfSent && <HalfSentNote halfSent={halfSent} />}
      </div>
      <div className={cx("flex items-center gap-1.5", actionsColumn)}>
        {halfSent && <PickAgain halfSent={halfSent} onPick={onPickAgain} onReopen={onReopen} />}
        {onView && !halfSent && (
          <Button
            variant="secondary"
            size="sm"
            onClick={onView}
            aria-label={t("files.viewName", { name: file.name })}
          >
            {t("files.view")}
          </Button>
        )}
        {meta && !halfSent && (
          <Button variant="secondary" size="sm" onClick={onDownload}>
            <Icon name="down" className="size-3.5" /> {t("files.download")}
          </Button>
        )}
        {onDelete && (
          <Button variant="danger" size="sm" onClick={onDelete} aria-label={t("files.delete")}>
            <Icon name="trash" />
          </Button>
        )}
      </div>
    </li>
  );
}

function Picture({
  name,
  picture,
  playable,
  onView,
}: {
  name: string;
  picture: string | null;
  playable: boolean;
  onView: (() => void) | null;
}) {
  let face: ReactNode = <span className="type-plate">{typeLetters(name)}</span>;
  if (picture !== null) {
    face = (
      <span className="stamp thumb">
        <img src={picture} alt="" draggable={false} />
        {playable && <span className="play-mark" />}
      </span>
    );
  }
  const place = "row-span-2 self-start sm:row-span-1 sm:self-center";
  if (!onView) {
    return (
      <span aria-hidden className={place}>
        {face}
      </span>
    );
  }
  return (
    <button
      type="button"
      aria-hidden
      tabIndex={-1}
      className={cx(place, "cursor-pointer")}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onView}
    >
      {face}
    </button>
  );
}
