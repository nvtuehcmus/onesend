import { ApiErrorCode } from "@onesend/shared/contract";
import { api } from "./api";
import { isApiError } from "./errors";
import { getLocale, translate } from "./i18n";

/**
 * The bot check, run without the widget ever touching this origin.
 *
 * The widget (a third-party script) runs on the check page, which is served
 * from an origin of its own (apps/check) and shown here in a frame. Being
 * another origin, it can read nothing this app stores and nothing of this
 * page: not the link secret, not a ticket, not a key. When the visitor
 * passes, it hands the widget's token to this page, which exchanges it for a
 * clearance cookie itself. The page stays where it is meanwhile, so whatever
 * it was doing (entering by link, say) simply runs again afterwards.
 */

/** What the check page sends (see src/check/check.ts). */
export type CheckMessage =
  { type: "onesend-check"; token: string } | { type: "onesend-check-failed" };

/** The visitor closed the check without passing it. */
export class BotCheckCancelled extends Error {
  constructor() {
    super("the bot check was closed");
    this.name = "BotCheckCancelled";
  }
}

/**
 * The token in a message, if the message is one the check page sent: from the
 * check page's origin, from the frame this page opened, and well formed.
 */
export function tokenFrom(
  event: MessageEvent,
  origin: string,
  frame: Window | null,
): string | null {
  if (event.origin !== origin || frame === null || event.source !== frame) return null;
  const data = event.data as Partial<{ type: unknown; token: unknown }> | null;
  if (data?.type !== "onesend-check" || typeof data.token !== "string") return null;
  if (data.token.length > 0 && data.token.length <= 2048) return data.token;
  return null;
}

const CANCEL_BUTTON =
  "mt-5 ml-auto flex max-[20rem]:mr-4 min-h-11 items-center justify-center px-5 text-[0.82rem] font-semibold tracking-[0.07em] whitespace-nowrap uppercase transition-colors [font-stretch:86%] border-[1.5px] border-ink text-ink hover:bg-ink hover:text-paper";

/** Shows the check page in a modal frame; resolves once a clearance cookie is set. */
export function passBotCheck(page: string): Promise<void> {
  const locale = getLocale();
  const address = new URL(page);
  address.searchParams.set("lang", locale);
  return new Promise<void>((resolve, reject) => {
    const dialog = document.createElement("dialog");
    dialog.className =
      "dialog m-auto w-[min(22.75rem,max(18.75rem,100vw-1.5rem))] max-w-full overflow-hidden p-0";
    dialog.setAttribute("aria-label", translate(locale, "check.title"));

    // As wide inside as the widget, which is 300 by 65 pixels. In the chat it has no more room than that.
    const sheet = document.createElement("div");
    sheet.className = "mx-auto max-w-75 py-6";
    const heading = document.createElement("h2");
    heading.className = "display text-[1.45rem] max-[20rem]:px-4";
    heading.textContent = translate(locale, "check.title");
    const frame = document.createElement("iframe");
    frame.src = address.href;
    frame.title = translate(locale, "check.title");
    frame.referrerPolicy = "no-referrer";
    frame.className = "mt-4 block h-[65px] w-full border-0";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = CANCEL_BUTTON;
    cancel.textContent = translate(locale, "common.cancel");
    sheet.append(heading, frame, cancel);
    dialog.append(sheet);

    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      if (dialog.open) dialog.close();
      dialog.remove();
      if (error === undefined) resolve();
      else reject(error);
    };
    const onMessage = (event: MessageEvent) => {
      const token = tokenFrom(event, address.origin, frame.contentWindow);
      if (token === null) return;
      api.clearance(token).then(
        () => finish(),
        (failure: unknown) => {
          if (failure instanceof Error) finish(failure);
          else finish(new Error("the clearance was refused"));
        },
      );
    };

    window.addEventListener("message", onMessage);
    cancel.addEventListener("click", () => finish(new BotCheckCancelled()));
    // Escape closes a modal dialog; closing it any way counts as giving up.
    dialog.addEventListener("close", () => finish(new BotCheckCancelled()));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * Runs an action; if the server asks for the bot check first, runs the check
 * and then the action once more. Giving up on the check is passed on as an
 * error, like any other.
 */
export async function withBotCheck<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!isApiError(error, ApiErrorCode.clearanceRequired)) throw error;
    const { botCheck } = await api.config();
    if (!botCheck.page) throw error;
    await passBotCheck(botCheck.page);
    return action();
  }
}
