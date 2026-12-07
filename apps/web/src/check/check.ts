/**
 * The bot-check page. It is served from an origin of its own (apps/check),
 * shown by the app in a frame, and it is the only document that loads a
 * third-party script (the Turnstile widget). Being another origin, it can
 * reach nothing the app stores. It talks to no API either: when the visitor
 * passes, it hands the widget's token to the app, and only to the app's
 * origin, which exchanges it for a clearance itself.
 *
 * Its two settings arrive in meta tags the check Worker fills in: the app's
 * origin and the widget's site key.
 */
import type { CheckMessage } from "../lib/clearance";
import { translate } from "../lib/i18n";
import type { Locale } from "../lib/i18n";
import "../fonts.css";
import "../styles.css";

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

/** Sends a message to the app, and to nothing else: a page that frames this one from elsewhere learns nothing. */
function tell(message: CheckMessage): void {
  if (window.parent !== window && appOrigin) window.parent.postMessage(message, appOrigin);
}

/** Says something in the widget's place. */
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
