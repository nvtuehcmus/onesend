export type EventParameters = Record<string, string | number | boolean>;

export interface AnalyticsSources {
  script: readonly string[];
  img: readonly string[];
  connect: readonly string[];
}
