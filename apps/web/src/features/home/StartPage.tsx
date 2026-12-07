import { sessionPath } from "@onesend/shared/protocol";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";

import { ModeTabs } from "../../components/ModeTabs";
import { TabPanel, Tabs } from "../../components/Tabs";
import { Sheet } from "../../components/ui";
import { track } from "../../lib/analytics";
import { useI18n } from "../../lib/i18n";
import { navigate } from "../../lib/router";
import { EnterForm } from "./EnterForm";
import { SendForm } from "./SendForm";
import { Steps } from "./Steps";
import { useSend } from "./use-send";

type Side = "send" | "receive";

/** The start page: send something, or receive what another device sent. One of them shows at a time. */
export function StartPage() {
  const { t } = useI18n();
  const [side, setSide] = useState<Side>("send");
  const send = useSend();
  const code = useRef<HTMLInputElement>(null);

  const pick = (next: Side, pressed: boolean) => {
    if (next !== "receive" || !pressed) {
      setSide(next);
      return;
    }
    // Drawn before the tap is over: only then may a phone open its keyboard for the code.
    flushSync(() => setSide(next));
    code.current?.focus();
  };

  let step: 1 | 2 = 1;
  if (send.something) step = 2;
  return (
    <Sheet>
      {/* The page's title, for screen readers and the outline; the sheet speaks for itself. */}
      <h1 className="sr-only">{t("home.title")}</h1>
      <ModeTabs mode="code" />
      <div className="mt-7 flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <Tabs<Side>
          set="side"
          label={t("home.sides")}
          tabs={[
            { id: "send", label: t("send.title") },
            { id: "receive", label: t("home.receive") },
          ]}
          value={side}
          onPick={pick}
        />
        {side === "send" && <Steps now={step} byLink={send.mode === "link"} />}
      </div>

      <TabPanel set="side" id="send" value={side} className="mt-6">
        <SendForm send={send} />
      </TabPanel>
      <TabPanel set="side" id="receive" value={side} className="mt-7">
        <div className="grid gap-x-12 gap-y-8 md:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
          <EnterForm
            codeField={code}
            submitLabel={t("receive.submit")}
            onEntered={(handle) => {
              track("join_session");
              navigate(sessionPath(handle.code));
            }}
          />
          <div className="space-y-3 border-t border-rule pt-5 text-[0.9rem] leading-snug text-ink-2 md:border-t-0 md:border-l md:pt-1 md:pl-8">
            <p className="caps text-ink-3">{t("receive.noCode")}</p>
            <p>
              <span className="font-semibold text-ink">{t("receive.phone")}</span>{" "}
              {t("receive.phoneHow")}
            </p>
            <p>
              <span className="font-semibold text-ink">{t("receive.link")}</span>{" "}
              {t("receive.linkHow")}
            </p>
          </div>
        </div>
      </TabPanel>
    </Sheet>
  );
}
