import { plugins } from "../../bootstrap/plugins";
import type { JobsEnv } from "../../config/env";
import type { JobQueue } from "./ports/queue.port";

export function createQueue<Message>(env: JobsEnv): JobQueue<Message> {
  return plugins.queue(env);
}
