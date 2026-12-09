import type { Bytes } from "@onesend/server/protocol";

import type { UploadJournal } from "../../modules/transfer";
import { handleOf } from "../../shared/lib/file-handles";
import type { UploadRecord } from "../../shared/lib/upload-records";
import {
  forgetUploadRecord,
  saveChunkDigest,
  saveUploadRecord,
} from "../../shared/lib/upload-records";

export class Journal implements UploadJournal {
  private broken = false;

  constructor(
    private readonly code: string,
    private readonly file: File,
    private fileId: string | null,
    private readonly events: {
      onRecord: (record: UploadRecord) => void;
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
