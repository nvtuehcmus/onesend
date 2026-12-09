import type { Locale } from "../../../../shared/lib/i18n";
import { translate } from "../../../../shared/lib/i18n";
import type { CheckMessage } from "../../ports/bot-check.port";
import "../../../../shared/fonts.css";
import "../../../../shared/styles.css";

interface Turnstile {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      language: string;
      callback: (token: string) => void;
      "error-callback": () => void;
    },
  ): string;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

function setting(name: string): string {
  return document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? "";
}

const requested = new URLSearchParams(window.location.search).get("lang");
let locale: Locale = "en";
if (requested === "vi" || requested === "en") locale = requested;
else if (navigator.language.toLowerCase().startsWith("vi")) locale = "vi";
const appOrigin = setting("onesend-app-origin");
const siteKey = setting("onesend-site-key");
const root = document.getElementById("check")!;

function tell(message: CheckMessage): void {
  if (window.parent !== window && appOrigin) window.parent.postMessage(message, appOrigin);
}

function say(text: "check.failed" | "check.unframed"): void {
  const line = document.createElement("p");
  line.className = "leading-relaxed text-ink-2";
  line.textContent = translate(locale, text);
  root.replaceChildren(line);
}

function loadScript(source: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = source;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("the bot-check script did not load"));
    document.head.append(script);
  });
}

async function run(): Promise<void> {
  document.documentElement.lang = locale;
  if (window.parent === window || !appOrigin || !siteKey) {
    say("check.unframed");
    return;
  }
  const failed = () => {
    say("check.failed");
    tell({ type: "onesend-check-failed" });
  };
  await loadScript("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");
  if (!window.turnstile) {
    failed();
    return;
  }
  window.turnstile.render(root, {
    sitekey: siteKey,
    language: locale,
    callback: (token) => tell({ type: "onesend-check", token }),
    "error-callback": failed,
  });
}

run().catch(() => say("check.failed"));
