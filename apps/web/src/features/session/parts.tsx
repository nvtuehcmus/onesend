import type { SessionView as View } from "@onesend/shared/contract";
import { formatSessionCode } from "@onesend/shared/protocol";
import type { DragEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";

import { QrCode } from "../../components/QrCode";
import { Button, CopyButton, cx, Icon, Modal, Progress, RubberStamp } from "../../components/ui";
import { useConfig } from "../../lib/config";
import { errorText } from "../../lib/errors";
import { droppedFiles, pickFiles } from "../../lib/file-handles";
import { formatBytes, formatRate, percent } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { HalfSent, TransferItem } from "./transfers";

/**
 * The head of a session's sheet: its code, a way to copy it, and a way to
 * invite another device (the link and the QR code wait in a dialog). The
 * owner's one switch, deleting the session, sits at the far end.
 */
export function SessionHead({
  view,
  onInvite,
  onDestroy,
}: {
  view: View;
  onInvite: () => void;
  /** For the owner only. */
  onDestroy: (() => void) | null;
}) {
  const { t } = useI18n();
  const config = useConfig();
  const plus = config?.upgrade?.planId === view.planId;
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <p className="caps text-ink-3">{t("session.code")}</p>
          {plus && (
            <span data-testid="session-plan" className="sticker sticker-blue sticker-small">
              {t("session.plus")}
            </span>
          )}
          {view.state === "locked" && <RubberStamp>{t("session.locked")}</RubberStamp>}
        </div>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-3">
          {/* The page's heading: to a screen reader, "Session code 1234 5678". */}
          <h1
            data-testid="session-code"
            aria-label={`${t("session.code")} ${formatSessionCode(view.code)}`}
            className="code text-[clamp(2rem,7vw,2.6rem)] leading-none"
          >
            {formatSessionCode(view.code)}
          </h1>
          <div className="flex flex-wrap gap-2">
            <CopyButton text={view.code} label={t("share.copy")} copiedLabel={t("share.copied")} />
            <Button variant="secondary" size="sm" onClick={onInvite}>
              {t("share.invite")}
            </Button>
          </div>
        </div>
        {view.burnAfterDownloads !== null && (
          <p className="caps mt-3 text-red-ink">
            {t("session.burn", { count: view.burnAfterDownloads, used: view.usage.downloads })}
          </p>
        )}
      </div>
      {onDestroy && <DestroyButton onDestroy={onDestroy} />}
    </header>
  );
}

/** Deletes the session for everyone, once the owner confirms. */
function DestroyButton({ onDestroy }: { onDestroy: () => void }) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  return (
    <>
      <Button
        variant="danger"
        size="sm"
        // At the far end of the head, also when it wraps under the code.
        className="ml-auto"
        onClick={() => setConfirming(true)}
      >
        {t("owner.destroy")}
      </Button>
      <Modal
        open={confirming}
        title={t("owner.destroy.title")}
        onClose={() => setConfirming(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger-solid"
              onClick={() => {
                setConfirming(false);
                onDestroy();
              }}
            >
              {t("owner.destroy.confirm")}
            </Button>
          </>
        }
      >
        <p>{t("owner.destroy.body")}</p>
      </Modal>
    </>
  );
}

/**
 * Letting another device in: who may enter, the code to read out, the link to
 * send, and the QR code to scan. A link of an older session carries its key
 * after `#`, which is set apart so that it can be seen.
 */
export function InviteDialog({
  open,
  onClose,
  code,
  link,
  kind,
}: {
  open: boolean;
  onClose: () => void;
  code: string;
  link: string;
  kind: "link" | "password" | "open";
}) {
  const { t } = useI18n();
  const mark = link.indexOf("#");
  let address = link;
  let secret = "";
  if (mark >= 0) {
    address = link.slice(0, mark);
    secret = link.slice(mark);
  }
  let help: string;
  if (kind === "password") help = t("share.passwordHelp");
  else if (kind === "open") help = t("share.openHelp");
  else help = t("share.linkHelp");
  return (
    <Modal
      open={open}
      title={t("share.title")}
      onClose={onClose}
      wide
      footer={
        <Button variant="secondary" onClick={onClose}>
          {t("common.close")}
        </Button>
      }
    >
      <p className="text-pretty">{help}</p>
      <div className="grid items-start gap-x-7 gap-y-6 pt-2 sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-5">
          <div>
            <p className="caps text-ink-3">{t("session.code")}</p>
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
              <p className="code text-[2.2rem] leading-none text-ink">{formatSessionCode(code)}</p>
              <CopyButton text={code} label={t("share.copy")} copiedLabel={t("share.copied")} />
            </div>
          </div>
          <div>
            <p className="caps mb-1.5 text-ink-3">{t("share.link")}</p>
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-stretch">
              <p
                data-testid="share-link"
                className="min-w-0 flex-1 border-b-[1.5px] border-ink bg-well px-3 py-2.5 font-mono text-[0.8rem] leading-relaxed break-all text-ink"
              >
                {address}
                {secret && <span className="text-blue">{secret}</span>}
              </p>
              <CopyButton
                text={link}
                label={t("share.copy")}
                copiedLabel={t("share.copied")}
                className="self-start sm:self-stretch"
              />
            </div>
          </div>
        </div>
        <figure className="justify-self-center">
          <QrCode text={link} label={t("share.qr")} />
          <figcaption className="caps mt-3 w-[168px] text-center text-balance text-ink-3">
            {t("share.qr")}
          </figcaption>
        </figure>
      </div>
    </Modal>
  );
}

/** Tells the owner that wrong passwords or links were tried, and lets entry reopen. */
export function EntryAttempts({ view, onReopen }: { view: View; onReopen: () => void }) {
  const { t } = useI18n();
  if (!view.attempts || view.attempts.failed === 0) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-[1.5px] border-manila-ink/45 bg-manila px-3.5 py-3 text-[0.9rem] leading-snug text-manila-ink">
      <span>
        {t("owner.attempts", { count: view.attempts.failed })}{" "}
        {view.attempts.blocked && t("owner.attemptsBlocked")}
      </span>
      <Button variant="secondary" size="sm" onClick={onReopen}>
        {t("owner.reopen")}
      </Button>
    </div>
  );
}

/**
 * Where files go in. It is drawn as a letter slot, and it opens when files are
 * held over it, or over the workspace around it (`highlighted`).
 */
export function DropZone({
  onFiles,
  highlighted = false,
  hint,
}: {
  onFiles: (files: File[]) => void;
  highlighted?: boolean;
  hint?: string;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    // The workspace around takes drops too; this one is handled here.
    event.stopPropagation();
    setOver(false);
    onFiles(droppedFiles(event.dataTransfer));
  };

  // Chrome and Edge pick through their own picker: its files can be read again after a reload.
  const choose = () => {
    if (!input.current) return;
    void pickFiles(input.current, true).then((files) => {
      if (files && files.length > 0) onFiles(files);
    });
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      // A press anywhere on the plate, its button included, chooses files.
      onClick={choose}
      data-over={over || highlighted}
      className="slot-plate cursor-pointer"
    >
      <div aria-hidden className="slot" />
      <p className="mt-4">
        {t("files.drop")}{" "}
        <button
          type="button"
          className="font-semibold text-blue underline decoration-[1.5px] underline-offset-4 hover:decoration-2"
        >
          {t("files.choose")}
        </button>
      </p>
      <p className="mt-1 text-[0.8rem] text-balance text-ink-3">{hint ?? t("files.dropHint")}</p>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="file-input"
        // Opened by the plate's own press, which must not see this one too.
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
    </div>
  );
}

/** What happened to a half-sent file, or how to finish it. */
export function HalfSentNote({ halfSent }: { halfSent: HalfSent }) {
  const { t } = useI18n();
  if (halfSent.error !== null) {
    return (
      <p data-testid="half-sent-error" className="mt-2 text-[0.8rem] leading-snug text-red-ink">
        {errorText(t, halfSent.error)}
      </p>
    );
  }
  let why = t("files.halfSentStopped");
  if (halfSent.earlier) why = t("files.halfSentReloaded");
  let how = t("files.halfSentPick");
  if (halfSent.reopen) how = t("files.halfSentReopen");
  return (
    <p className="mt-2 text-[0.8rem] leading-snug text-ink-2">
      {why} {how}
    </p>
  );
}

/**
 * The way to finish a half-sent file: pick it again, or, where the page kept
 * its handle, let the browser read it again.
 */
export function PickAgain({
  halfSent,
  onPick,
  onReopen,
}: {
  halfSent: HalfSent;
  onPick: (picked: File) => void;
  onReopen: () => void;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const go = () => {
    if (halfSent.reopen) {
      onReopen();
      return;
    }
    if (!input.current) return;
    void pickFiles(input.current, false).then((files) => {
      const first = files?.[0];
      if (first) onPick(first);
    });
  };
  let label = t("files.pickAgain");
  if (halfSent.reopen) label = t("transfer.resume");
  return (
    <>
      <Button size="sm" onClick={go} disabled={halfSent.checking}>
        {label}
      </Button>
      <input
        ref={input}
        type="file"
        hidden
        data-testid="pick-again-input"
        onChange={(event) => {
          const first = event.target.files?.[0];
          event.target.value = "";
          if (first) onPick(first);
        }}
      />
    </>
  );
}

/**
 * The head of a list whose files can be deleted together: a box that ticks
 * every file this device may delete, and, once some are ticked, the button
 * that deletes them after asking.
 */
export function SelectionBar({
  total,
  ticked,
  everything,
  busy,
  onTickAll,
  onDelete,
}: {
  /** Files this device may delete. */
  total: number;
  /** How many of them are ticked. */
  ticked: number;
  /** The ticked files are every file of the session. */
  everything: boolean;
  /** A deletion is under way. */
  busy: boolean;
  onTickAll: (checked: boolean) => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const box = useRef<HTMLInputElement>(null);
  const some = ticked > 0 && ticked < total;
  useEffect(() => {
    if (box.current) box.current.indeterminate = some;
  }, [some]);

  let deleteLabel: string;
  let deleteTitle: string;
  if (everything) {
    deleteLabel = t("files.deleteAll", { count: ticked });
    deleteTitle = t("files.deleteAllTitle");
  } else {
    deleteLabel = t("files.deletePicked", { count: ticked });
    deleteTitle = t("files.deleteTitle");
  }
  return (
    <div
      data-testid="selection-bar"
      className="sticky top-0 z-10 flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-y border-rule bg-paper py-2"
    >
      <label className="flex cursor-pointer items-center gap-3 text-[0.9rem] font-medium">
        <input
          ref={box}
          type="checkbox"
          data-testid="tick-all"
          className="tick mt-0"
          checked={ticked === total}
          onChange={(event) => onTickAll(event.target.checked)}
        />
        {t("files.pickAll")}
      </label>
      {ticked > 0 && (
        <Button
          variant="danger-solid"
          size="sm"
          disabled={busy}
          onClick={() => setConfirming(true)}
        >
          <Icon name="trash" className="size-3.5" />
          {deleteLabel}
        </Button>
      )}
      <Modal
        open={confirming}
        title={deleteTitle}
        onClose={() => setConfirming(false)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="danger-solid"
              onClick={() => {
                setConfirming(false);
                onDelete();
              }}
            >
              {t("files.delete")}
            </Button>
          </>
        }
      >
        <p>{t("files.deleteBody", { count: ticked })}</p>
      </Modal>
    </div>
  );
}

const RUNNING_TEXT = {
  upload: "transfer.uploading",
  download: "transfer.downloading",
} as const;

const DIRECT_TEXT = { upload: "transfer.sending", download: "transfer.receiving" } as const;

const STATE_TEXT = {
  queued: "transfer.queued",
  done: "transfer.done",
  failed: "transfer.failed",
  cancelled: "transfer.cancelled",
} as const;

const TRANSFER_ORDER = { running: 0, failed: 1, queued: 2, cancelled: 3, done: 4 } as const;

/** What moves now comes first, what is over last: only the first few show without scrolling. */
function movingFirst(items: readonly TransferItem[]): readonly TransferItem[] {
  return [...items].sort((a, b) => TRANSFER_ORDER[a.state] - TRANSFER_ORDER[b.state]);
}

const PROGRESS_STATE = {
  queued: "idle",
  running: "moving",
  done: "done",
  failed: "failed",
  cancelled: "idle",
} as const;

/** What this device is sending and receiving right now. */
export function TransferList({
  items,
  direct = false,
  onCancel,
  onResume,
  onDismiss,
}: {
  items: readonly TransferItem[];
  /** To and from another device, and not the server: nothing is "uploaded". */
  direct?: boolean;
  onCancel: (key: string) => void;
  /** Null where a file that stopped has to be sent again. */
  onResume: ((key: string) => void) | null;
  onDismiss: (key: string) => void;
}) {
  const { t, locale } = useI18n();
  const titleId = useId();
  if (items.length === 0) return null;
  return (
    <div>
      <p id={titleId} className="moving-title caps border-b border-rule pt-3 pb-2 text-ink-2">
        {t("transfer.title")}
      </p>
      <ul aria-labelledby={titleId}>
        {movingFirst(items).map((item) => {
          const active = item.state === "queued" || item.state === "running";
          // Stopped on the network or a busy server: it goes on by itself.
          const waiting = item.state === "failed" && item.retryIn !== null;
          const resumable = !active && item.direction === "upload" && item.state !== "done";
          let status: string;
          if (waiting) status = t("transfer.retrying", { seconds: item.retryIn ?? 0 });
          else if (item.state !== "running") status = t(STATE_TEXT[item.state]);
          else if (direct) status = t(DIRECT_TEXT[item.direction]);
          else status = t(RUNNING_TEXT[item.direction]);
          let arrow: "up" | "down" = "down";
          if (item.direction === "upload") arrow = "up";
          let progress = percent(item.doneBytes, item.size);
          if (item.state === "done") progress = 100;
          let progressState: "moving" | "idle" | "done" | "failed" = PROGRESS_STATE[item.state];
          if (waiting) progressState = "idle";
          // Whole or not begun: one line, with no bar.
          const brief = item.state === "done" || (item.state === "queued" && item.doneBytes === 0);
          let bytes = formatBytes(item.size, locale);
          if (!brief) bytes = `${formatBytes(item.doneBytes, locale)} / ${bytes}`;
          return (
            <li
              key={item.key}
              data-testid="transfer"
              data-state={item.state}
              data-waiting={waiting}
              className={cx(
                "border-b border-rule",
                brief && "py-1.5",
                !brief && "moving py-3",
                resumable && onResume && "moving-stopped",
              )}
            >
              <div className="moving-head">
                <Icon name={arrow} className="moving-way text-ink-3" />
                <div
                  className={cx(
                    "moving-words min-w-0 flex-1",
                    brief && "sm:flex sm:items-baseline sm:gap-4",
                  )}
                >
                  <p className={cx("moving-name truncate font-medium", brief && "sm:flex-1")}>
                    {item.name}
                  </p>
                  <p className="moving-status mt-0.5 font-mono text-[0.76rem] text-ink-3">
                    {status}&nbsp;· <span className="whitespace-nowrap">{bytes}</span>
                    {item.state === "running" && item.rate !== null && (
                      <>
                        &nbsp;·{" "}
                        <span className="whitespace-nowrap">{formatRate(item.rate, locale)}</span>
                      </>
                    )}
                    {item.compressed && <>&nbsp;· {t("transfer.compressed")}</>}
                    {item.nearby && <>&nbsp;· {t("transfer.nearby")}</>}
                  </p>
                </div>
                <div className="moving-buttons flex items-center gap-3">
                  {resumable && onResume && (
                    <Button variant="secondary" size="sm" onClick={() => onResume(item.key)}>
                      {t("transfer.resume")}
                    </Button>
                  )}
                  {(active || waiting) && (
                    <Button variant="ghost" size="sm" onClick={() => onCancel(item.key)}>
                      {t("transfer.cancel")}
                    </Button>
                  )}
                  {!active && !waiting && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onDismiss(item.key)}
                      aria-label={t("transfer.dismiss")}
                    >
                      <Icon name="close" />
                    </Button>
                  )}
                </div>
              </div>
              {!brief && (
                <div className="moving-bar mt-2.5">
                  <Progress value={progress} state={progressState} />
                </div>
              )}
              {item.state === "failed" && (
                <p className="moving-why mt-2 text-[0.8rem] text-red-ink">
                  {errorText(t, item.error)}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Shown once per session before a device downloads a file it did not upload. */
export function RecipientNotice({
  open,
  onAccept,
  onClose,
}: {
  open: boolean;
  onAccept: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <Modal
      open={open}
      title={t("notice.title")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={onAccept}>{t("notice.accept")}</Button>
        </>
      }
    >
      <p>{t("notice.body1")}</p>
      <p className="border-[1.5px] border-manila-ink/45 bg-manila px-3.5 py-3 font-medium text-manila-ink">
        {t("notice.body2")}
      </p>
    </Modal>
  );
}
