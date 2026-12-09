import type { QueuePlugin } from "../../ports/queue-plugin.port";
import { cloudflareQueue } from "./queues.adapter";

export const cloudflareQueuePlugin: QueuePlugin = (env) => cloudflareQueue(env.PURGE);
