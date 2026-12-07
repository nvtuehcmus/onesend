import { useState } from "react";

import { Alert, Button, Icon, Sheet } from "../../components/ui";
import { errorText } from "../../lib/errors";
import { carriesFiles, droppedFiles } from "../../lib/file-handles";
import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { openSink } from "../../lib/sinks";
import type { ChunkSink, LanIncoming, P2pConnection } from "../../transfer";
import { lanStatusLine, NotePad } from "../session/note/NotePad";
import { DropZone, TransferList } from "../session/parts";
import { DeviceGlyph, toneOf } from "./DeviceStamp";
import { transferItems } from "./items";
import { useWakeLock } from "./use-wake-lock";

/** The files one device offers the other. */
const offered = (files: readonly LanIncoming[]) => files.filter(({ state }) => state === "offered");

/** Two devices that are connected: the files and the text between them. */
export function Connected({
  connection,
  onLeave,
}: {
  connection: P2pConnection;
  onLeave: () => void;
}) {
  const { t } = useI18n();
  const { device, lan, view, over } = connection;
  const [error, setError] = useState<string | null>(null);
  // The files this device has agreed to receive, by id.
  const [taken, setTaken] = useState<ReadonlySet<string>>(() => new Set());
  useWakeLock();

  const send = async (files: File[]) => {
    // One after another: they are listed in the order they were chosen.
    for (const file of files) await lan.shareFile(file);
  };

  /** Receives files one after another, to where the browser saves downloads. */
  const take = async (files: readonly LanIncoming[]) => {
    setError(null);
    setTaken((current) => new Set([...current, ...files.map(({ id }) => id)]));
    for (const { id, name, size } of files) {
      // Not taken back while the ones before it came in.
      if (!offered(lan.getSnapshot().incoming).some((file) => file.id === id)) continue;
      let sink: ChunkSink;
      try {
        ({ sink } = await openSink(name, size, false));
      } catch (failure) {
        setError(errorText(t, failure));
        lan.dismiss(id);
        continue;
      }
      // How it went is in the list.
      await lan.receive(id, sink).catch(() => undefined);
    }
  };

  /** Takes a file off the list, and stops it if it is on its way. */
  const remove = (id: string) => {
    lan.withdraw(id);
    lan.cancelReceive(id);
    lan.dismiss(id);
  };

  const waiting = offered(view.incoming).filter(({ id }) => !taken.has(id));
  return (
    <Sheet size="work">
      <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-center gap-4">
          <span className={`dev-mark ${toneOf(device.id)}`}>
            <DeviceGlyph label={device.label} />
          </span>
          <div className="min-w-0">
            {!over && <p className="caps text-ink-3">{t("p2p.connectedTo")}</p>}
            <h1 className="display mt-1 text-[clamp(1.7rem,6vw,2.3rem)] wrap-anywhere">
              {device.name}
            </h1>
            <p className="mt-1 font-mono text-[0.76rem] text-ink-3">{device.label}</p>
          </div>
        </div>
        {!over && (
          <Button variant="danger" size="sm" className="ml-auto" onClick={onLeave}>
            {t("p2p.disconnect")}
          </Button>
        )}
      </header>
      {(over || error !== null) && (
        <div className="mt-6 space-y-3">
          {error !== null && <Alert>{error}</Alert>}
          {over && (
            <Alert tone="warning">
              <span className="flex flex-wrap items-center justify-between gap-3">
                {t("p2p.gone", { name: device.name })}
                <Button variant="secondary" size="sm" onClick={onLeave}>
                  {t("p2p.findAnother")}
                </Button>
              </span>
            </Alert>
          )}
        </div>
      )}

      <div
        className="workspace mt-6 border-t-2 border-ink pt-6"
        // Dropped beside the letter slot, files are still sent: the browser would open them instead.
        onDragOver={(event) => {
          if (carriesFiles(event.dataTransfer)) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!carriesFiles(event.dataTransfer)) return;
          event.preventDefault();
          if (!over) void send(droppedFiles(event.dataTransfer));
        }}
      >
        <div className="ws-drop">
          {!over && <DropZone hint={t("p2p.dropHint")} onFiles={(files) => void send(files)} />}
        </div>
        <div className="ws-items">
          <div className="ws-list space-y-5">
            {waiting.length > 0 && (
              <Offer
                from={device.name}
                files={waiting}
                onTake={() => void take(waiting)}
                onDecline={() => waiting.forEach(({ id }) => lan.dismiss(id))}
              />
            )}
            <TransferList
              items={transferItems(view, taken)}
              direct
              onCancel={remove}
              onResume={null}
              onDismiss={remove}
            />
          </div>
        </div>
        <div className="ws-text">
          <NotePad
            text={lan.note}
            status={lanStatusLine(t, view.peers.filter(({ state }) => state === "open").length)}
            placeholder={t("note.lanPlaceholder")}
          />
        </div>
      </div>
    </Sheet>
  );
}

/** What the other device wants to send: taken or turned down together. */
function Offer({
  from,
  files,
  onTake,
  onDecline,
}: {
  from: string;
  files: readonly LanIncoming[];
  onTake: () => void;
  onDecline: () => void;
}) {
  const { t, locale } = useI18n();
  const total = files.reduce((sum, { size }) => sum + size, 0);
  let count = t("send.files", { count: files.length });
  if (files.length === 1) count = t("send.oneFile");
  return (
    <div data-testid="offer" className="border-[1.5px] border-ink bg-well p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="caps text-ink-2">{t("p2p.offers", { name: from })}</p>
        <p className="font-mono text-[0.8rem] text-ink-3">
          {count} · {formatBytes(total, locale)}
        </p>
      </div>
      <ul className="mt-3 max-h-56 space-y-2 overflow-y-auto">
        {files.map((file) => (
          <li key={file.id}>
            <p className="flex min-w-0 items-baseline gap-3">
              <span className="truncate font-medium" title={file.name}>
                {file.name}
              </span>
              <span className="shrink-0 font-mono text-[0.76rem] text-ink-3">
                {formatBytes(file.size, locale)}
              </span>
            </p>
            {file.risky && (
              <p className="mt-0.5 flex items-center gap-1.5 text-[0.8rem] text-manila-ink">
                <Icon name="warning" className="size-3.5" /> {t("files.risky")}
              </p>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onDecline}>
          {t("p2p.decline")}
        </Button>
        <Button size="sm" onClick={onTake}>
          <Icon name="down" className="size-3.5" /> {t("lan.receive")}
        </Button>
      </div>
    </div>
  );
}
