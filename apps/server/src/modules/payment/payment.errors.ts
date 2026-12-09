export class NoticeRefused extends Error {
  constructor(readonly reason: "unsigned" | "stale" | "signature" | "malformed") {
    super(`payment notice refused: ${reason}`);
    this.name = "NoticeRefused";
  }
}
