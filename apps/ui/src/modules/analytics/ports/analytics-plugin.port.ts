import type { AnalyticsSources } from "../analytics.types";
import type { Analytics } from "./analytics.port";

export interface AnalyticsPlugin {
  create(property: string): Analytics;

  readonly sources: AnalyticsSources;
}
