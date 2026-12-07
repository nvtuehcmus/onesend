/**
 * The chat's page. It is served from an origin of its own (apps/chat), shown by
 * the app in a frame, and it is the only document that loads the chat: a script
 * of StepX's, which draws it and sends what is written in it to StepX. Being
 * another origin, it can reach nothing the app stores.
 *
 * Its settings arrive in meta tags the chat Worker fills in: the app's origin,
 * and which chat to show.
 */
import { PAY_PATH } from "./pay-link";
import { CHAT_CLOSED, CHAT_OPEN, CHAT_OPENED } from "./protocol";
import "../fonts.css";
import "./chat.css";

declare global {
  interface Window {
    /** Left by StepX's script. With this launcher the chat has no button of its own: the page has one. */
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

/** Sends a message to the app, and to nothing else: a page that frames this one from elsewhere learns nothing. */
function tell(message: string): void {
  window.parent.postMessage(message, appOrigin);
}

/** Whether the chat is open, as StepX's script marks its button; null before it is there. */
function opened(): string | null {
  return trigger.getAttribute("aria-expanded");
}

/** The message a link in the chat is in: the most there is around it that the chat scrolls. */
function messageOf(link: Element): Element {
  let message = link;
  while (message.parentElement && getComputedStyle(message.parentElement).overflowY === "visible") {
    message = message.parentElement;
  }
  return message;
}

/**
 * Has the visitor pay in the chat: the page a pay link leads to is shown under
 * the message with the link, the last one if there are several. It is the
 * app's own page, in a frame, so StepX's script can neither read nor change it.
 */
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
    // It takes no room until it says how much it needs.
    page.style.cssText =
      "display: block; width: 100%; height: 0; margin-bottom: 12px; border: 0; scroll-margin: 40px 0 16px";
    messageOf(link).after(page);
  };

  new MutationObserver(look).observe(chat, { childList: true, subtree: true });

  window.addEventListener("message", ({ origin, source, data }: MessageEvent<unknown>) => {
    if (origin !== appOrigin || source !== page.contentWindow || typeof data !== "number") return;
    page.style.height = `${data}px`;
    // The end of the chat stays in sight: the page, or what was said after it, unless the page is in use.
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
      // There it is, closed: the visitor has asked for it.
      pressed = true;
      trigger.click();
    }
  }).observe(trigger, { attributeFilter: ["aria-expanded"] });

  window.addEventListener("message", ({ origin, source, data }: MessageEvent<unknown>) => {
    if (origin !== appOrigin || source !== window.parent || data !== CHAT_OPEN) return;
    if (opened() === "true") tell(CHAT_OPENED);
    else if (opened() === "false") trigger.click();
  });

  // StepX's script draws the chat in a shadow root, on an element it adds to this page.
  new MutationObserver((_, added) => {
    for (const { shadowRoot: chat } of document.body.children) {
      if (!chat) continue;
      added.disconnect();
      payIn(chat);
    }
  }).observe(document.body, { childList: true });

  // The app lets nothing it shows use the microphone, so the chat is not to offer it.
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
