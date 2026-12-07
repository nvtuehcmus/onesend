import type { NoteResponse, NoteWriteResponse } from "@onesend/shared/contract";
import { toBase64Url } from "@onesend/shared/protocol";

import { fail } from "../shared/error";
import type { NoteWrite } from "./session.policy";

/** Worker-side half of the shared note: passes requests to the session object. */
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
