import type { Bytes, FileMeta } from "@onesend/server/protocol";
import { useEffect, useState } from "react";

import type { SessionHandle } from "../../../modules/transfer";
import { SealedFile } from "../../../modules/transfer";
import { api } from "../../../shared/lib/api";
import type { OpenedFile, Transfers } from "../transfers";

export type ReadableFile = OpenedFile & { meta: FileMeta };

export interface FileBytes {
  readonly size: number;
  read(start: number, end: number, signal?: AbortSignal): Promise<Bytes>;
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
  | { phase: "open"; bytes: FileBytes; local: boolean }
  | { phase: "failed"; error: unknown };

const OPENING: Opening = { phase: "opening" };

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
