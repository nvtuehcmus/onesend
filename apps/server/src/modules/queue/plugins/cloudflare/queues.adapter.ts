import type { JobQueue } from "../../ports/queue.port";

export function cloudflareQueue<Message>(queue: Queue): JobQueue<Message> {
  return {
    limits: { messages: 100, bytes: 200_000 },

    async send(message, delaySeconds) {
      await queue.send(message, { delaySeconds });
    },

    async sendBatch(messages) {
      await queue.sendBatch(messages.map((body) => ({ body })));
    },
  };
}
