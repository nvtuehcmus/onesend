import type { EventParameters } from "../analytics.types";

export interface Analytics {
  load(): void;

  silence(silent: boolean): void;

  consent(granted: boolean): void;

  send(event: string, parameters: EventParameters): void;

  forget(): void;
}
