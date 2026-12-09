import type { Analytics } from "../../ports/analytics.port";

declare global {
  interface Window {
    dataLayer?: unknown[];
  }
}

const COOKIE_SECONDS = 13 * 30 * 24 * 60 * 60;

function gtag(..._args: unknown[]): void {
  // eslint-disable-next-line prefer-rest-params
  window.dataLayer!.push(arguments);
}

export function gtagAnalytics(id: string): Analytics {
  let loaded = false;
  return {
    load() {
      if (loaded) return;
      loaded = true;
      window.dataLayer = window.dataLayer ?? [];
      gtag("consent", "default", {
        ad_storage: "denied",
        ad_user_data: "denied",
        ad_personalization: "denied",
        analytics_storage: "granted",
      });
      gtag("set", {
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        cookie_domain: "none",
        cookie_expires: COOKIE_SECONDS,
        cookie_update: false,
      });
      gtag("js", new Date());
      gtag("config", id);
      const script = document.createElement("script");
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
      document.head.append(script);
    },

    silence(silent) {
      (window as unknown as Record<string, boolean>)[`ga-disable-${id}`] = silent;
    },

    consent(granted) {
      if (!loaded) return;
      let storage = "denied";
      if (granted) storage = "granted";
      gtag("consent", "update", { analytics_storage: storage });
    },

    send(event, parameters) {
      gtag("event", event, parameters);
    },

    forget() {
      const names = document.cookie
        .split(";")
        .map((cookie) => cookie.split("=")[0]!.trim())
        .filter((name) => name === "_ga" || name.startsWith("_ga_"));
      const host = window.location.hostname;
      const parts = host.split(".");
      const domains = [""];
      for (let index = 0; index < parts.length - 1; index += 1) {
        domains.push(`; Domain=.${parts.slice(index).join(".")}`);
      }
      for (const name of names) {
        for (const domain of domains) document.cookie = `${name}=; Max-Age=0; Path=/${domain}`;
      }
    },
  };
}
