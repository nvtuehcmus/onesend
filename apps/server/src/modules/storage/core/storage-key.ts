const ROOT = "v1";
const ID = /^[0-9a-f]{32}$/;

function id(value: string): string {
  if (!ID.test(value)) throw new Error("blob key part is not a 32-character hexadecimal id");
  return value;
}

export const blobKeys = {
  root: () => `${ROOT}/`,
  session: (uid: string) => `${ROOT}/${id(uid)}/`,
  slot: (uid: string, slotId?: string) => {
    const first = `${ROOT}/${id(uid)}/_slot`;
    if (slotId === undefined) return first;
    return `${first}/${id(slotId)}`;
  },
  noteEntry: (uid: string, entryId: string) => `${ROOT}/${id(uid)}/_note/${id(entryId)}`,
  file: (uid: string, fileId: string) => `${ROOT}/${id(uid)}/${id(fileId)}/`,
  meta: (uid: string, fileId: string) => `${ROOT}/${id(uid)}/${id(fileId)}/_meta`,
  thumb: (uid: string, fileId: string) => `${ROOT}/${id(uid)}/${id(fileId)}/_thumb`,
  chunk: (uid: string, fileId: string, index: number) => {
    if (!Number.isInteger(index) || index < 0) throw new Error("chunk index is not valid");
    return `${ROOT}/${id(uid)}/${id(fileId)}/${index}`;
  },

  uidOfSessionPrefix(prefix: string): string | null {
    const match = /^v1\/([0-9a-f]{32})\/$/.exec(prefix);
    if (!match) return null;
    return match[1]!;
  },
} as const;
