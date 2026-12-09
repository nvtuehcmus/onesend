import { ChatRef } from "@onesend/server/contract";
import { useEffect, useRef, useState } from "react";

import { CHAT_ORIGIN } from "../../config/origins";
import type { PayLink } from "../../modules/chat";
import { readPayLink } from "../../modules/chat";
import { Spinner } from "../../shared/components/ui";
import { useConfig } from "../../shared/lib/config";
import { useI18n } from "../../shared/lib/i18n";
import { usePass } from "../../shared/lib/pass";
import { useTitle } from "../../shared/lib/title";
import { Donate } from "../sponsor/SupportDialog";
import type { SellingConfig } from "../upgrade/parts";
import { UpgradeDialog } from "../upgrade/UpgradeDialog";
import { PaySheet } from "./PaySheet";

const MEMO_MAX = 25;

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

export function inChat(): boolean {
  return window.parent !== window;
}

export function PayPage() {
  const { t } = useI18n();
  const page = useRef<HTMLDivElement>(null);
  const [link] = useState(() => readPayLink(window.location.hash));
  useTitle("onesend");

  useEffect(() => {
    const paper = page.current;
    if (!paper || !inChat()) return;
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
