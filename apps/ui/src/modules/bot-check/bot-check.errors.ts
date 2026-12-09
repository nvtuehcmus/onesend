export class BotCheckCancelled extends Error {
  constructor() {
    super("the bot check was closed");
    this.name = "BotCheckCancelled";
  }
}
