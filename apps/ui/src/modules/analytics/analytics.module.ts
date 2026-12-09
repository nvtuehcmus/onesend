import { plugins } from "../../bootstrap/plugins";
import { MEASUREMENT_ID } from "../../config/measurement";
import type { Analytics } from "./ports/analytics.port";

function createAnalytics(): Analytics | null {
  if (!MEASUREMENT_ID) return null;
  return plugins.analytics.create(MEASUREMENT_ID);
}

export const analytics = createAnalytics();
