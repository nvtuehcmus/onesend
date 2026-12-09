import type { NoteResponse, NoteWriteResponse } from "../../shared/contract";
import { fail } from "../../shared/error";
import { toBase64Url } from "../../shared/protocol";
import type { NoteWrite } from "../session/session.rules";

export class NoteService {
  constructor(private readonly env: Env) {}

  private object(code: string) {
    return this.env.SESSIONS.getByName(code);
  }

  async read(code: string, ticket: string): Promise<NoteResponse> {
    const result = await this.object(code).readNote(ticket);
    if (!result.ok) fail(result.error);
    return {
      last: result.last,
      entries: result.entries.map((entry) => ({ seq: entry.seq, data: toBase64Url(entry.data) })),
    };
  }

  async write(
    code: string,
    ticket: string,
    write: Omit<NoteWrite, "size">,
    data: Uint8Array,
  ): Promise<NoteWriteResponse> {
    const result = await this.object(code).writeNote(ticket, write, data);
    if (!result.ok) fail(result.error);
    return { seq: result.seq, compact: result.compact };
  }
}
