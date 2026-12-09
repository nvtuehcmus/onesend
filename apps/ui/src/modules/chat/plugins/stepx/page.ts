import { CHAT_CLOSED, CHAT_OPEN, CHAT_OPENED, PAY_PATH } from "../../ports/chat.port";
import "../../../../shared/fonts.css";
import "./page.css";

declare global {
  interface Window {
    initChatbotWidget?: (options: {
      agentId: string;
      channelId: string;
      apiBaseUrl: string;
      mode: "live";
      launcher: "trigger";
    }) => unknown;
  }
}

function setting(name: string): string {
  return document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? "";
}

const appOrigin = setting("onesend-app-origin");
const trigger = document.getElementById("stepx-chat-trigger")!;

function tell(message: string): void {
  window.parent.postMessage(message, appOrigin);
}

function opened(): string | null {
  return trigger.getAttribute("aria-expanded");
}

function messageOf(link: Element): Element {
  let message = link;
  while (message.parentElement && getComputedStyle(message.parentElement).overflowY === "visible") {
    message = message.parentElement;
  }
  return message;
}

function payIn(chat: ShadowRoot): void {
  const page = document.createElement("iframe");
  page.title = "onesend";
  page.allow = "clipboard-write";
  let shown: HTMLAnchorElement | undefined;

  const look = () => {
    const link = Array.from(chat.querySelectorAll("a")).findLast(
      ({ origin, pathname }) => origin === appOrigin && pathname === PAY_PATH,
    );
    if (link === shown && page.isConnected === Boolean(link)) return;
    shown = link;
    page.remove();
    if (!link) return;
    page.src = link.href;
    page.style.cssText =
      "display: block; width: 100%; height: 0; margin-bottom: 12px; border: 0; scroll-margin: 40px 0 16px";
    messageOf(link).after(page);
  };

  new MutationObserver(look).observe(chat, { childList: true, subtree: true });

  window.addEventListener("message", ({ origin, source, data }: MessageEvent<unknown>) => {
    if (origin !== appOrigin || source !== page.contentWindow || typeof data !== "number") return;
    page.style.height = `${data}px`;
    const list = page.parentElement;
    if (!page.nextElementSibling) page.scrollIntoView({ block: "nearest" });
    else if (chat.activeElement !== page) list?.scrollTo({ top: list.scrollHeight });
  });
}

function run(): void {
  let pressed = false;
  new MutationObserver(() => {
    if (opened() === "true") {
      pressed = true;
      tell(CHAT_OPENED);
    } else if (pressed) {
      tell(CHAT_CLOSED);
    } else {
      pressed = true;
      trigger.click();
    }
  }).observe(trigger, { attributeFilter: ["aria-expanded"] });

  window.addEventListener("message", ({ origin, source, data }: MessageEvent<unknown>) => {
    if (origin !== appOrigin || source !== window.parent || data !== CHAT_OPEN) return;
    if (opened() === "true") tell(CHAT_OPENED);
    else if (opened() === "false") trigger.click();
  });

  new MutationObserver((_, added) => {
    for (const { shadowRoot: chat } of document.body.children) {
      if (!chat) continue;
      added.disconnect();
      payIn(chat);
    }
  }).observe(document.body, { childList: true });

  const speech = window as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  delete speech.SpeechRecognition;
  delete speech.webkitSpeechRecognition;

  const script = document.createElement("script");
  script.src = setting("onesend-chat-script");
  script.onload = () => {
    window.initChatbotWidget?.({
      agentId: setting("onesend-chat-agent"),
      channelId: setting("onesend-chat-channel"),
      apiBaseUrl: setting("onesend-chat-api"),
      mode: "live",
      launcher: "trigger",
    });
  };
  document.head.append(script);
}

if (window.parent !== window && appOrigin) run();
