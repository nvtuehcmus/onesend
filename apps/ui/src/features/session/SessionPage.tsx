import { formatSessionCode, parseLinkSecret } from "@onesend/server/protocol";
import { useEffect, useState } from "react";

import type { EntrySecret, SessionHandle } from "../../modules/transfer";
import { accessKind } from "../../modules/transfer";
import { later } from "../../shared/components/later";
import { Alert, Button, RubberStamp, Sheet, Spinner } from "../../shared/components/ui";
import { api } from "../../shared/lib/api";
import { enterHere } from "../../shared/lib/enter";
import { errorText } from "../../shared/lib/errors";
import { useI18n } from "../../shared/lib/i18n";
import { homePath, navigate } from "../../shared/lib/router";
import { forgetSession, loadSession } from "../../shared/lib/store";
import { useTitle } from "../../shared/lib/title";
import { EnterForm } from "../home/EnterForm";
import { EntrySheet } from "./EntrySheet";

const loadView = async () => (await import("./SessionView")).SessionView;
const SessionView = later(loadView);

export function fetchSessionView(): void {
  loadView().catch(() => undefined);
}

type Phase =
  | { name: "loading" }
  | { name: "enter"; need: "password" | "link" | "failed"; error: string | null }
  | { name: "ready"; handle: SessionHandle; noticeAccepted: boolean }
  | { name: "ended" };

function forgetLinkInAddress(): void {
  if (!window.location.hash) return;
  history.replaceState(history.state, "", window.location.pathname + window.location.search);
}

export function SessionPage({ code }: { code: string }) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);
  useTitle("onesend");
  useEffect(fetchSessionView, []);

  useEffect(() => {
    let current = true;
    setPhase({ name: "loading" });
    void (async () => {
      const stored = await loadSession(code).catch(() => null);
      if (!current) return;
      if (stored) {
        forgetLinkInAddress();
        setPhase({ name: "ready", ...stored });
        return;
      }
      try {
        const kind = await accessKind(api, code);
        if (!current) return;
        const linkSecret = parseLinkSecret(window.location.hash);
        let secret: EntrySecret;
        if (kind === "open") {
          secret = { open: true };
        } else if (kind === "link" && linkSecret) {
          secret = { linkSecret };
        } else {
          setPhase({ name: "enter", need: kind, error: null });
          return;
        }
        const handle = await enterHere(code, secret);
        forgetLinkInAddress();
        if (current) setPhase({ name: "ready", handle, noticeAccepted: false });
      } catch (error) {
        if (current) setPhase({ name: "enter", need: "failed", error: errorText(t, error) });
      }
    })();
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, attempt]);

  const entered = (handle: SessionHandle) => {
    forgetLinkInAddress();
    setPhase({ name: "ready", handle, noticeAccepted: false });
  };

  if (phase.name === "loading") {
    return (
      <p className="flex items-center gap-3 text-desk-soft">
        <Spinner /> {t("session.loading")}
      </p>
    );
  }

  if (phase.name === "ended") {
    return (
      <Sheet size="narrow">
        <RubberStamp>{t("session.ended.stamp")}</RubberStamp>
        <h1 className="display mt-7 text-[1.9rem]">{t("session.ended.title")}</h1>
        <p className="mt-3 leading-relaxed text-ink-2">{t("session.ended.body")}</p>
        <Button className="mt-7" onClick={() => navigate(homePath(locale))}>
          {t("session.ended.home")}
        </Button>
      </Sheet>
    );
  }

  if (phase.name === "enter") {
    return (
      <EntrySheet code={code}>
        {phase.need === "password" && (
          <>
            <p className="mt-4 mb-6 leading-relaxed text-ink-2">
              {t("enter.forSession", { code: formatSessionCode(code) })}
            </p>
            <EnterForm code={code} onEntered={entered} />
          </>
        )}
        {phase.need === "link" && (
          <div className="mt-6">
            <Alert tone="info">{t("enter.linkOnly")}</Alert>
          </div>
        )}
        {phase.need === "failed" && (
          <div className="mt-6 space-y-5">
            <Alert>{phase.error}</Alert>
            <div className="flex flex-wrap gap-2.5">
              <Button variant="secondary" onClick={() => setAttempt((count) => count + 1)}>
                {t("common.retry")}
              </Button>
              <Button variant="secondary" onClick={() => navigate(homePath(locale))}>
                {t("session.ended.home")}
              </Button>
            </div>
          </div>
        )}
      </EntrySheet>
    );
  }

  return (
    <SessionView
      key={phase.handle.ticket}
      handle={phase.handle}
      noticeAccepted={phase.noticeAccepted}
      onEntered={entered}
      onEnded={() => {
        void forgetSession(code);
        setPhase({ name: "ended" });
      }}
    />
  );
}
