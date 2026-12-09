export class SinkUnavailableError extends Error {
  constructor() {
    super("this browser cannot save a file of this size");
    this.name = "SinkUnavailableError";
  }
}

export class SaveCancelledError extends Error {
  constructor() {
    super("saving was cancelled");
    this.name = "SaveCancelledError";
  }
}
