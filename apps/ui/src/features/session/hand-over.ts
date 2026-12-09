export interface HandOver {
  files: File[];
  text: string;
}

const waiting = new Map<string, HandOver>();

export function handOver(code: string, what: HandOver): void {
  waiting.set(code, what);
}

export function peekHandOver(code: string): HandOver | null {
  return waiting.get(code) ?? null;
}

export function clearHandOver(code: string): void {
  waiting.delete(code);
}
