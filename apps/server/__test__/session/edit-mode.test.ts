import { routes, slotToWire } from "@onesend/shared/contract";
import { createOpenSlot, generateSessionKeyBytes } from "@onesend/shared/protocol";
import { describe, expect, it } from "vitest";

import {
  call,
  createSession,
  dataOf,
  declareFile,
  errorCode,
  join,
  uploadAll,
  view,
} from "../helpers";

/** Stand-in for a sealed note message: the server never opens one, so only the size matters. */
const NOTE_ENTRY = new Uint8Array(1 + 12 + 256 + 16).fill(7);

function writeNote(code: string, ticket: string): Promise<Response> {
  return call("POST", routes.note(code), { ticket, body: NOTE_ENTRY });
}

describe("what the devices that enter may change", () => {
  it("is nothing by default: they download and read only", async () => {
    // A request without the choice, as an older page sends it.
    const slot = await createOpenSlot(generateSessionKeyBytes());
    const response = await call("POST", routes.sessions(), {
      headers: { "cf-connecting-ip": "198.51.100.251" },
      json: { slot: slotToWire(slot), burnAfterDownloads: null },
    });
    expect(response.status).toBe(201);
    const { code, ticket } = await dataOf<{ code: string; ticket: string }>(response);
    expect((await view(code, ticket)).membersEdit).toBe(false);
  });

  it("in a download-only session: the owner changes things, the others only take", async () => {
    const session = await createSession({ membersEdit: false });
    const member = await join(session);
    expect((await view(session.code, member)).membersEdit).toBe(false);

    // The owner adds a file and writes; the member can download it and read.
    const file = await declareFile(session.code, session.owner, 100);
    await uploadAll(session.code, file);
    expect((await writeNote(session.code, session.owner)).status).toBe(201);
    const download = routes.download(session.code, file.fileId);
    expect((await call("POST", download, { ticket: member })).status).toBe(200);
    expect((await call("GET", routes.note(session.code), { ticket: member })).status).toBe(200);

    // The member can add no file, delete none, and not write.
    const declared = await call("POST", routes.files(session.code), {
      ticket: member,
      json: { ...file.declaration, fileId: "ab".repeat(16) },
    });
    expect(declared.status).toBe(403);
    expect(await errorCode(declared)).toBe("OWNER_ONLY");
    const deleted = await call("DELETE", routes.file(session.code, file.fileId), {
      ticket: member,
    });
    expect(await errorCode(deleted)).toBe("OWNER_ONLY");
    const deletedTogether = await call("POST", routes.deleteFiles(session.code), {
      ticket: member,
      json: { fileIds: [file.fileId] },
    });
    expect(await errorCode(deletedTogether)).toBe("OWNER_ONLY");
    const written = await writeNote(session.code, member);
    expect(written.status).toBe(403);
    expect(await errorCode(written)).toBe("OWNER_ONLY");
  });

  it("in a session that lets them, the others add files and write too", async () => {
    const session = await createSession({ membersEdit: true });
    const member = await join(session);
    expect((await view(session.code, member)).membersEdit).toBe(true);
    const file = await declareFile(session.code, member, 100);
    await uploadAll(session.code, file);
    expect((await writeNote(session.code, member)).status).toBe(201);
  });
});
