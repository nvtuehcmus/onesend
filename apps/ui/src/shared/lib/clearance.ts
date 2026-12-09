import { ApiErrorCode } from "@onesend/server/contract";

import { BotCheckCancelled, tokenFrom } from "../../modules/bot-check";
import { api } from "./api";
import { isApiError } from "./errors";
import { getLocale, translate } from "./i18n";

const CANCEL_BUTTON =
  "mt-5 ml-auto flex max-[20rem]:mr-4 min-h-11 items-center justify-center px-5 text-[0.82rem] font-semibold tracking-[0.07em] whitespace-nowrap uppercase transition-colors [font-stretch:86%] border-[1.5px] border-ink text-ink hover:bg-ink hover:text-paper";

export function passBotCheck(page: string): Promise<void> {
  const locale = getLocale();
  const address = new URL(page);
  address.searchParams.set("lang", locale);
  return new Promise<void>((resolve, reject) => {
    const dialog = document.createElement("dialog");
    dialog.className =
      "dialog m-auto w-[min(22.75rem,max(18.75rem,100vw-1.5rem))] max-w-full overflow-hidden p-0";
    dialog.setAttribute("aria-label", translate(locale, "check.title"));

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
    dialog.addEventListener("close", () => finish(new BotCheckCancelled()));
    document.body.append(dialog);
    dialog.showModal();
  });
}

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
