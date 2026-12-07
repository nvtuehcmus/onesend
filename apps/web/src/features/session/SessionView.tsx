import type { SessionView as View } from "@onesend/shared/contract";
import type { Bytes, FileMeta } from "@onesend/shared/protocol";
import { buildShareLink } from "@onesend/shared/protocol";
import type { SessionHandle } from "../../transfer";
import { pickNearbyCopy } from "../../transfer";
import type { ReactNode } from "react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { Alert, Button, RubberStamp, Sheet, Spinner } from "../../components/ui";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { carriesFiles, droppedFiles } from "../../lib/file-handles";
import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { openSink, SaveCancelledError } from "../../lib/sinks";
import { acceptNotice } from "../../lib/store";
import { EnterForm } from "../home/EnterForm";
import { EntrySheet } from "./EntrySheet";
import { FileList } from "./FileList";
import { clearHandOver, peekHandOver } from "./hand-over";
import { useLan } from "./lan/use-lan";
import { NotePad, serverStatusLine } from "./note/NotePad";
import { useServerNote } from "./note/use-server-note";
import {
  DropZone,
  EntryAttempts,
  InviteDialog,
  RecipientNotice,
  SessionHead,
  TransferList,
} from "./parts";
import { SessionOptions } from "./SessionOptions";
import { showable } from "./showable";
import { Thumbs } from "./thumbs/thumbs";
import type { OpenedFile } from "./transfers";
import { Transfers } from "./transfers";
import { useSessionView } from "./use-session";
import { Viewer } from "./viewer/Viewer";

type Readable = OpenedFile & { meta: FileMeta };

/**
 * A session: its code at the head, then the files and the text. Devices of the
 * session on the same network find each other on their own, and a file one of
 * them sent is taken straight from it instead of from the server.
 */
export function SessionView({
  handle,
  noticeAccepted: noticeAcceptedAtStart,
  onEntered,
  onEnded,
}: {
  handle: SessionHandle;
  noticeAccepted: boolean;
  /** This device has entered the session again, as another device than `handle` is for. */
  onEntered: (handle: SessionHandle) => void;
  onEnded: () => void;
}) {
  const { t, locale } = useI18n();
  const { lan, snapshot: lanSnapshot, tap: lanTap } = useLan(handle);
  const { note, status: noteStatus, tap: noteTap } = useServerNote(handle);
  const taps = useMemo(() => [lanTap, noteTap], [lanTap, noteTap]);
  const { state, refresh } = useSessionView(handle, taps);
  const transfers = useMemo(() => new Transfers(handle), [handle]);
  const items = useSyncExternalStore(transfers.subscribe, transfers.getSnapshot);
  const halfSent = useSyncExternalStore(transfers.subscribe, transfers.getHalfSent);
  const thumbs = useMemo(() => new Thumbs(handle), [handle]);
  const pictures = useSyncExternalStore(thumbs.subscribe, thumbs.getSnapshot);
  const [noticeAccepted, setNoticeAccepted] = useState(noticeAcceptedAtStart);
  // A file of somebody else's, and what to do with it once its recipient has read the notice.
  const [waiting, setWaiting] = useState<{ file: Readable; then: "download" | "view" } | null>(
    null,
  );
  // The file being shown, by id.
  const [viewing, setViewing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  // Files ticked to be deleted together, by id, and whether that is under way.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [deleting, setDeleting] = useState(false);
  // Files held anywhere over the workspace: the letter slot opens for them.
  const [dragging, setDragging] = useState(false);
  // What the start page handed over when it created this session.
  const handed = useMemo(() => peekHandOver(handle.code), [handle.code]);
  const handedFiles = useRef(false);
  // The text box shows what its text holds when it opens and then follows
  // edits from other devices, so handed-over text goes in before it opens.
  const [textPending, setTextPending] = useState(() => Boolean(handed?.text));

  // Taken once: coming back to this page later must not send it again.
  useEffect(() => clearHandOver(handle.code), [handle.code]);

  // The local network is joined while the page is open; a member of a locked
  // session leaves it at once, and joins again when the owner unlocks. So does
  // one the owner's new password has put out, until it is back.
  const outside = state.phase === "outside";
  const closed = outside || state.phase === "locked";
  useEffect(() => {
    if (closed) lan?.disable();
    else lan?.enable();
  }, [lan, closed]);

  // Uploads stop while this device is outside, and go on once it is back.
  const stopped = useRef<string[]>([]);
  useEffect(() => {
    if (!outside) {
      for (const key of stopped.current) transfers.resume(key);
      stopped.current = [];
      return;
    }
    for (const item of transfers.getSnapshot()) {
      if (item.direction !== "upload" || item.state === "cancelled") continue;
      stopped.current.push(item.key);
      transfers.cancel(item.key);
    }
  }, [transfers, outside]);

  // A file sent from here is also offered to the devices on the same network, and given its picture.
  useEffect(() => {
    transfers.onDeclared = (file, fileId, grant) => {
      void lan?.shareFile(file, fileId);
      thumbs.send(file, fileId, grant);
    };
  }, [transfers, lan, thumbs]);
  useEffect(() => () => thumbs.close(), [thumbs]);

  useEffect(() => {
    transfers.onChange = refresh;
    return () => transfers.cancelAll();
  }, [transfers, refresh]);

  // Uploads that an earlier page of this browser left half-sent are offered
  // to finish, and stopped uploads go on once the network is back.
  useEffect(() => transfers.watch(), [transfers]);
  let listed: readonly OpenedFile[] | null = null;
  if (state.phase === "ready") listed = state.files;
  useEffect(() => {
    if (!listed) return;
    const entries = listed.map((file) => file.entry);
    transfers.seeFiles(entries);
    thumbs.seeFiles(entries);
  }, [listed, transfers, thumbs]);

  useEffect(() => {
    if (state.phase === "ended") {
      transfers.cancelAll();
      onEnded();
    }
  }, [state.phase, transfers, onEnded]);

  // The files handed over start uploading as soon as the session is known...
  let view: View | null = null;
  if (state.phase === "ready") view = state.view;
  useEffect(() => {
    if (!view || !handed || handedFiles.current) return;
    handedFiles.current = true;
    upload(handed.files, view.limits.maxSessionBytes - view.usage.bytes);
    // `upload` reads only what it is given.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once, when the session is known
  }, [view, handed]);

  // ...and the text goes into the text box once the box has loaded.
  useEffect(() => {
    if (!note || noteStatus === "loading" || !handed || !textPending) return;
    note.text.edit({ index: note.text.value().length, remove: 0, insert: handed.text });
    setTextPending(false);
  }, [note, noteStatus, handed, textPending]);

  /** Starts uploads, as many of `chosen` as fit in the space that is left. */
  function upload(chosen: File[], spaceLeft: number) {
    setError(null);
    // A file may take all the space the session has left; the server checks
    // the exact figure (sealing adds a little to every chunk).
    let left = Math.max(0, spaceLeft);
    for (const file of chosen) {
      if (file.size > left) {
        setError(t("files.tooLarge", { name: file.name, max: formatBytes(left, locale) }));
        continue;
      }
      left -= file.size;
      transfers.upload(file);
    }
  }

  /** Runs an owner action and shows what went wrong, if anything. */
  const act = (action: () => Promise<void>) => {
    setError(null);
    action().then(refresh, (failure: unknown) => setError(errorText(t, failure)));
  };

  if (state.phase === "loading" || state.phase === "ended") {
    return (
      <p className="flex items-center gap-3 text-desk-soft">
        <Spinner /> {t("session.loading")}
      </p>
    );
  }
  if (state.phase === "locked") {
    return (
      <Sheet size="narrow">
        <h1>
          <RubberStamp>{t("session.locked")}</RubberStamp>
        </h1>
        <p className="mt-6 leading-relaxed">{t("session.lockedByOwner")}</p>
        <Button className="mt-6" variant="secondary" onClick={refresh}>
          {t("common.retry")}
        </Button>
      </Sheet>
    );
  }
  if (state.phase === "outside") {
    return (
      <EntrySheet code={handle.code}>
        <p className="mt-4 mb-6 leading-relaxed text-ink-2">{t("enter.again")}</p>
        <EnterForm
          code={handle.code}
          onEntered={(entered) => {
            // As the device it was, it goes on from where it stopped.
            if (entered.ticket === handle.ticket) refresh();
            else onEntered(entered);
          }}
        />
      </EntrySheet>
    );
  }
  if (state.phase === "error") {
    return (
      <Sheet size="narrow" className="space-y-5">
        <Alert>{errorText(t, state.error)}</Alert>
        <Button variant="secondary" onClick={refresh}>
          {t("common.retry")}
        </Button>
      </Sheet>
    );
  }

  const { files } = state;
  // A file this page is sending is listed with the transfers, not with the files.
  const sending = new Set<string | null>();
  for (const item of items) {
    if (item.direction === "upload" && item.state !== "done") sending.add(item.fileId);
  }
  const shown = files.filter((file) => !sending.has(file.entry.id));
  // Stored files that a device on the same network offers to hand over directly.
  const nearby = new Set(
    lanSnapshot.incoming
      .filter((item) => item.state === "offered" && item.storedId !== null)
      .filter((item) =>
        lanSnapshot.peers.some((peer) => peer.id === item.from && peer.state === "open"),
      )
      .map((item) => item.storedId),
  );
  const ready = state.view;
  const isOwner = ready.role === "owner";
  // The owner always may; the others only if the sender let them (the server enforces it).
  const canEdit = isOwner || ready.membersEdit;
  let linkSecret: Bytes | undefined;
  if (ready.kind === "link") linkSecret = handle.linkSecret ?? undefined;
  const link = buildShareLink(window.location.origin, handle.code, linkSecret);
  const addFiles = (chosen: File[]) => {
    if (canEdit) upload(chosen, ready.limits.maxSessionBytes - ready.usage.bytes);
  };

  // Its own files, or every file for the owner (the server enforces it).
  const mayDelete = (file: OpenedFile) => canEdit && (isOwner || file.entry.mine);
  const picked = shown.filter((file) => mayDelete(file) && ticked.has(file.entry.id));

  /** Once the server has deleted files: stops what this device still does with them. */
  const forget = (fileIds: readonly string[]) => {
    const gone = new Set(fileIds);
    transfers.forgetFiles(gone);
    for (const id of gone) lan?.withdrawCopy(id);
    setTicked((current) => new Set([...current].filter((id) => !gone.has(id))));
  };

  const deletePicked = () => {
    const ids = picked.map((file) => file.entry.id);
    setError(null);
    setDeleting(true);
    api
      .deleteFiles(handle.code, handle.ticket, ids)
      .then(
        () => forget(ids),
        (failure: unknown) => setError(errorText(t, failure)),
      )
      .finally(() => {
        setDeleting(false);
        // Even after a refusal: the requests before it may have deleted some.
        refresh();
      });
  };

  // Opening the save dialog must happen inside the click that asked for it.
  const startDownload = (file: Readable) => {
    setError(null);
    openSink(file.name, file.meta.size).then(
      ({ sink }) => {
        // Devices on the same network may offer a copy of this file. Take the
        // one the device that uploaded it offers, as the server confirms; any
        // other device could offer other bytes under the file's id. Else the server.
        const copies = lan?.copiesOf(file.entry.id) ?? [];
        if (!lan || copies.length === 0) {
          transfers.download(file, sink);
          return;
        }
        void pickNearbyCopy(copies, { name: file.name, size: file.meta.size }, (peerId) =>
          api.isUploaderPeer(handle.code, handle.ticket, file.entry.id, peerId),
        ).then((copy) => {
          if (!copy) transfers.download(file, sink);
          else {
            transfers.downloadNearby(file, sink, {
              receive: (into, onProgress) => lan.receive(copy.id, into, onProgress),
              cancel: () => lan.cancelReceive(copy.id),
            });
          }
        });
      },
      (failure: unknown) => {
        if (!(failure instanceof SaveCancelledError)) setError(errorText(t, failure));
      },
    );
  };

  const requestDownload = (file: OpenedFile) => {
    if (!file.meta) return;
    const readable = { ...file, meta: file.meta };
    if (noticeAccepted || file.entry.mine) startDownload(readable);
    else setWaiting({ file: readable, then: "download" });
  };

  /** How this browser shows a file; null when it cannot. */
  const previewed = (file: OpenedFile) => {
    if (!file.meta) return null;
    // Half of it could be shown only from this device.
    if (file.entry.state !== "complete" && !transfers.localFile(file.entry.id)) return null;
    return showable(file.name, file.meta.size);
  };

  const requestView = (file: OpenedFile) => {
    if (!file.meta) return;
    if (noticeAccepted || file.entry.mine) setViewing(file.entry.id);
    else setWaiting({ file: { ...file, meta: file.meta }, then: "view" });
  };

  let viewer: ReactNode = null;
  const viewed = files.find((file) => file.entry.id === viewing);
  if (viewed?.meta) {
    const file = { ...viewed, meta: viewed.meta };
    const preview = previewed(viewed);
    // To look through the images: not where looking at each one uses up a download.
    const images: Readable[] = [];
    if (preview?.kind === "image" && ready.burnAfterDownloads === null) {
      for (const other of shown) {
        if (other.meta && previewed(other)?.kind === "image") {
          images.push({ ...other, meta: other.meta });
        }
      }
    }
    if (preview) {
      viewer = (
        <Viewer
          file={file}
          preview={preview}
          picture={pictures.get(viewed.entry.id) ?? null}
          images={images}
          handle={handle}
          transfers={transfers}
          // Only a session entered by its link is sure to be: one with a password may have begun without.
          sealed={ready.kind === "link"}
          burnAfterDownloads={ready.burnAfterDownloads}
          onShow={requestView}
          onDownload={requestDownload}
          onClose={() => setViewing(null)}
        />
      );
    }
  }

  const destroy = () => {
    setError(null);
    api
      .destroy(handle.code, handle.ticket)
      .then(onEnded, (failure: unknown) => setError(errorText(t, failure)));
  };

  let onDestroy: (() => void) | null = null;
  if (isOwner) onDestroy = destroy;
  let notePlaceholder: string;
  if (!canEdit) notePlaceholder = t("note.placeholderReadOnly");
  else if (ready.membersEdit) notePlaceholder = t("note.placeholder");
  else notePlaceholder = t("note.placeholderOwner");

  return (
    <Sheet size="work">
      <SessionHead view={ready} onInvite={() => setInviting(true)} onDestroy={onDestroy} />
      {isOwner && <SessionOptions view={ready} handle={handle} onChanged={refresh} />}
      {(error !== null || (isOwner && (ready.attempts?.failed ?? 0) > 0)) && (
        <div className="mt-6 space-y-3">
          {error && <Alert>{error}</Alert>}
          {isOwner && (
            <EntryAttempts
              view={ready}
              onReopen={() => act(() => api.unlock(handle.code, handle.ticket))}
            />
          )}
        </div>
      )}

      <div
        className="workspace mt-7 border-t-2 border-ink pt-6"
        onDragOver={(event) => {
          if (!canEdit || !carriesFiles(event.dataTransfer)) return;
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={(event) => {
          setDragging(false);
          if (!carriesFiles(event.dataTransfer)) return;
          event.preventDefault();
          addFiles(droppedFiles(event.dataTransfer));
        }}
      >
        <div className="ws-drop">
          {canEdit && <DropZone onFiles={addFiles} highlighted={dragging} />}
          {!canEdit && (
            <p data-testid="read-only" className="text-[0.88rem] leading-snug text-ink-2">
              {t("session.readOnly")}
            </p>
          )}
        </div>
        <div className="ws-items">
          <div className="ws-list">
            <FileList
              files={shown}
              inSession={files.length}
              pictures={pictures}
              onNear={thumbs.near}
              nearby={nearby}
              halfSent={halfSent}
              canView={(file) => previewed(file) !== null}
              canDelete={mayDelete}
              ticked={ticked}
              deleting={deleting}
              onTicked={setTicked}
              onDeleteTicked={deletePicked}
              onView={requestView}
              onDownload={requestDownload}
              onDelete={(file) =>
                act(async () => {
                  await api.deleteFile(handle.code, handle.ticket, file.entry.id);
                  forget([file.entry.id]);
                })
              }
              onPickAgain={(fileId, picked) => transfers.pickAgain(fileId, picked)}
              onReopen={(fileId) => transfers.reopen(fileId)}
            />
          </div>
          {items.length > 0 && (
            <div className="ws-moving">
              <TransferList
                items={items}
                onCancel={(key) => transfers.cancel(key)}
                onResume={(key) => transfers.resume(key)}
                onDismiss={(key) => transfers.dismiss(key)}
              />
            </div>
          )}
        </div>
        {note && !textPending && (
          <div className="ws-text">
            <NotePad
              text={note.text}
              status={serverStatusLine(t, noteStatus)}
              placeholder={notePlaceholder}
              hint={t("note.hint")}
              readOnly={noteStatus === "loading" || !canEdit}
            />
          </div>
        )}
      </div>

      <InviteDialog
        open={inviting}
        onClose={() => setInviting(false)}
        code={handle.code}
        link={link}
        kind={ready.kind}
      />
      <RecipientNotice
        open={waiting !== null}
        onClose={() => setWaiting(null)}
        onAccept={() => {
          const pending = waiting;
          setWaiting(null);
          setNoticeAccepted(true);
          void acceptNotice(handle.code);
          if (pending?.then === "download") startDownload(pending.file);
          if (pending?.then === "view") setViewing(pending.file.entry.id);
        }}
      />
      {viewer}
    </Sheet>
  );
}
