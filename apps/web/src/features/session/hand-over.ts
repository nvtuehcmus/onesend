/**
 * What the start page hands to a session it has just created: the files to
 * upload and the text to put in its text box. Kept in memory, since going to
 * the session page does not reload the app; a reload loses only this, not the
 * session.
 */
export interface HandOver {
  files: File[];
  text: string;
}

const waiting = new Map<string, HandOver>();

export function handOver(code: string, what: HandOver): void {
  waiting.set(code, what);
}

/** What waits for this session, without taking it: safe to call while rendering. */
export function peekHandOver(code: string): HandOver | null {
  return waiting.get(code) ?? null;
}

export function clearHandOver(code: string): void {
  waiting.delete(code);
}
