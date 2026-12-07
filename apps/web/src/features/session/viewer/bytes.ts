import type { Bytes, FileMeta } from "@onesend/shared/protocol";
import { useEffect, useState } from "react";

import { api } from "../../../lib/api";
import type { SessionHandle } from "../../../transfer";
import { SealedFile } from "../../../transfer";
import type { OpenedFile, Transfers } from "../transfers";

/** A file of the session whose metadata could be read. */
export type ReadableFile = OpenedFile & { meta: FileMeta };

/** A file's bytes, wherever they are: on this device, or sealed on the server. */
export interface FileBytes {
  readonly size: number;
  /** The bytes from `start` up to `end` (not included), or up to the end of the file. */
  read(start: number, end: number, signal?: AbortSignal): Promise<Bytes>;
  /** The whole file, as the type it is shown as. */
  whole(
    mime: string,
    options?: { signal?: AbortSignal; onProgress?: (bytes: number) => void },
  ): Promise<Blob>;
}

function localBytes(file: File): FileBytes {
  return {
    size: file.size,
    read: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
    whole: (mime) => Promise.resolve(file.slice(0, file.size, mime)),
  };
}

export type Opening =
  | { phase: "opening" }
  /** `local`: the file is on this device, so reading it fetches nothing. */
  | { phase: "open"; bytes: FileBytes; local: boolean }
  | { phase: "failed"; error: unknown };

const OPENING: Opening = { phase: "opening" };

/**
 * Opens a file to be shown. One that this page sent is read from the device.
 * Any other is read from the server, which counts as downloading it.
 */
export function useFileBytes(
  file: ReadableFile,
  handle: SessionHandle,
  transfers: Transfers,
): Opening {
  const [opening, setOpening] = useState<Opening>(OPENING);
  const { id, chunks, chunkSize, mine } = file.entry;
  const { meta } = file;
  useEffect(() => {
    const local = transfers.localFile(id);
    if (local) {
      setOpening({ phase: "open", bytes: localBytes(local), local: true });
      return;
    }
    let sealed: SealedFile;
    try {
      sealed = new SealedFile({
        api,
        code: handle.code,
        ticket: handle.ticket,
        sessionKey: handle.sessionKey,
        entry: { id, chunks, chunkSize },
        meta,
      });
    } catch (error) {
      setOpening({ phase: "failed", error });
      return;
    }
    let closed = false;
    const open = () => {
      if (!closed) setOpening({ phase: "open", bytes: sealed, local: false });
    };
    // A device does not use up a download for a file of its own.
    let view: ReturnType<Transfers["view"]> | null = null;
    if (mine) open();
    else {
      view = transfers.view(id);
      view.ready.then(open, (error: unknown) => {
        if (!closed) setOpening({ phase: "failed", error });
      });
    }
    return () => {
      closed = true;
      sealed.close();
      view?.stop();
    };
  }, [id, chunks, chunkSize, mine, meta, handle, transfers]);
  return opening;
}
