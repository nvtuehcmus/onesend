import type { AnalyticsPlugin } from "../../ports/analytics-plugin.port";
import { gtagAnalytics } from "./gtag.adapter";

export const googleAnalyticsPlugin: AnalyticsPlugin = {
  create: gtagAnalytics,

  sources: {
    script: ["https://www.googletagmanager.com"],
    img: ["https://*.google-analytics.com", "https://www.googletagmanager.com"],
    connect: [
      "https://*.google-analytics.com",
      "https://*.analytics.google.com",
      "https://www.googletagmanager.com",
    ],
  },
};
