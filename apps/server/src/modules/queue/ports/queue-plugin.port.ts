import type { JobsEnv } from "../../../config/env";
import type { JobQueue } from "./queue.port";

export type QueuePlugin = <Message>(env: JobsEnv) => JobQueue<Message>;
