import type { QueueLimits } from "../queue.types";

export interface JobQueue<Message> {
  send(message: Message, delaySeconds: number): Promise<void>;

  sendBatch(messages: readonly Message[]): Promise<void>;

  readonly limits: QueueLimits;
}
