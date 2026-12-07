import { ChatRef } from "@onesend/shared/contract";
import { useEffect, useRef, useState } from "react";

import { CHAT_ORIGIN } from "../../chat/origin";
import type { PayLink } from "../../chat/pay-link";
import { readPayLink } from "../../chat/pay-link";
import { Spinner } from "../../components/ui";
import { useConfig } from "../../lib/config";
import { useI18n } from "../../lib/i18n";
import { usePass } from "../../lib/pass";
import { Donate } from "../sponsor/SupportDialog";
import type { SellingConfig } from "../upgrade/parts";
import { UpgradeDialog } from "../upgrade/UpgradeDialog";
import { PaySheet } from "./PaySheet";

/** The longest content a transfer's QR code carries. */
const MEMO_MAX = 25;

/** What a pay link is for, to be paid. */
function Payment({ link }: { link: PayLink }) {
  const { t } = useI18n();
  const config = useConfig();
  const pass = usePass();
  const chatRef = ChatRef.safeParse(link.chat).data;

  if (!config || pass.status === "loading") {
    return (
      <PaySheet title={t("support.loading")}>
        <Spinner />
      </PaySheet>
    );
  }
  if (link.what === "plus" && config.upgrade) {
    return <UpgradeDialog config={config as SellingConfig} chat={{ ref: chatRef }} />;
  }
  const { donation } = config.sponsorship;
  if (link.what === "gift" && donation) {
    // With the conversation's code in the transfer, Cún Nâu says there that it came.
    let { memo } = donation;
    if (chatRef && `${memo} ${chatRef}`.length <= MEMO_MAX) memo += ` ${chatRef}`;
    return (
      <PaySheet title={t("support.title")}>
        <Donate donation={{ ...donation, memo }} brief />
      </PaySheet>
    );
  }
  return <PaySheet title={t("notFound.title")}>{t("notFound.body")}</PaySheet>;
}

/** Whether the page is in a frame: the chat's, for no other may frame it (src/headers.ts). */
export function inChat(): boolean {
  return window.parent !== window;
}

/**
 * The page a pay link leads to (src/chat/pay-link.ts). The chat shows it too,
 * in a frame under the message with the link, which it makes as tall as the
 * page says it is (src/chat/chat.ts).
 */
export function PayPage() {
  const { t } = useI18n();
  const page = useRef<HTMLDivElement>(null);
  const [link] = useState(() => readPayLink(window.location.hash));

  useEffect(() => {
    const paper = page.current;
    if (!paper || !inChat()) return;
    // Its letters are as small as the chat's.
    document.documentElement.style.fontSize = "87.5%";
    const tell = () => window.parent.postMessage(paper.offsetHeight, CHAT_ORIGIN);
    tell();
    const measure = new ResizeObserver(tell);
    measure.observe(paper);
    return () => measure.disconnect();
  }, []);

  return (
    <div ref={page} className="mx-auto max-w-[29rem]">
      {link && <Payment link={link} />}
      {!link && <PaySheet title={t("notFound.title")}>{t("notFound.body")}</PaySheet>}
    </div>
  );
}
