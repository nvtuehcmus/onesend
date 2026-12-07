import type { Bytes } from "@onesend/shared/protocol";
import type { UploadJournal } from "../../transfer";

import { handleOf } from "../../lib/file-handles";
import type { UploadRecord } from "../../lib/upload-records";
import { forgetUploadRecord, saveChunkDigest, saveUploadRecord } from "../../lib/upload-records";

/**
 * Keeps one upload's record and chunk hashes in this browser, for a resume
 * after the page is gone. It never fails the upload: if the browser cannot
 * keep them, what was kept goes, and after a reload the half-sent file can
 * only be deleted.
 */
export class Journal implements UploadJournal {
  private broken = false;

  constructor(
    private readonly code: string,
    private readonly file: File,
    /** Null for a new upload, until the server knows the file. */
    private fileId: string | null,
    private readonly events: {
      /** The record of a new upload, as it is about to be kept. */
      onRecord: (record: UploadRecord) => void;
      /** The browser could not keep the upload's record: there is none now. */
      onLost: (fileId: string) => void;
    },
  ) {}

  async declared(fileId: string, chunkSize: number, chunks: number): Promise<void> {
    this.fileId = fileId;
    const { file } = this;
    const handle = await handleOf(file);
    let record: UploadRecord = {
      code: this.code,
      fileId,
      name: file.name,
      size: file.size,
      modified: file.lastModified,
      type: file.type,
      chunkSize,
      chunks,
      handleKept: handle !== null,
    };
    this.events.onRecord(record);
    await this.keep(async () => {
      record = await saveUploadRecord(record, handle);
    });
    // The handle could not be stored: after a reload, the file is picked again.
    if (!this.broken && !record.handleKept && handle) this.events.onRecord(record);
  }

  async chunk(index: number, digest: Bytes): Promise<void> {
    const { fileId } = this;
    if (fileId === null) return;
    await this.keep(() => saveChunkDigest(this.code, fileId, index, digest));
  }

  private async keep(work: () => Promise<void>): Promise<void> {
    if (this.broken) return;
    try {
      await work();
    } catch {
      this.broken = true;
      const { fileId } = this;
      if (fileId === null) return;
      await forgetUploadRecord(this.code, fileId).catch(() => undefined);
      this.events.onLost(fileId);
    }
  }
}
