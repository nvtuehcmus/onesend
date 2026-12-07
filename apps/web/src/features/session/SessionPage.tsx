import { formatSessionCode, parseLinkSecret } from "@onesend/shared/protocol";
import type { EntrySecret, SessionHandle } from "../../transfer";
import { accessKind } from "../../transfer";
import { useEffect, useState } from "react";

import { Alert, Button, RubberStamp, Sheet, Spinner } from "../../components/ui";
import { api } from "../../lib/api";
import { enterHere } from "../../lib/enter";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { homePath, navigate } from "../../lib/router";
import { forgetSession, loadSession } from "../../lib/store";
import { EnterForm } from "../home/EnterForm";
import { EntrySheet } from "./EntrySheet";
import { SessionView } from "./SessionView";

type Phase =
  | { name: "loading" }
  /**
   * This device could not enter on its own: the session wants a password
   * (`password`), opens only through its share link (`link`), or refused
   * (`failed`, with the reason in `error`).
   */
  | { name: "enter"; need: "password" | "link" | "failed"; error: string | null }
  | { name: "ready"; handle: SessionHandle; noticeAccepted: boolean }
  | { name: "ended" };

/**
 * Removes the link secret from the address bar and from this history entry once
 * the device has stored what it needs, so the key does not stay in the browser's
 * history, its suggestions, history synced to other devices, or a shared screen.
 * The share link is rebuilt from storage when the page shows it.
 */
function forgetLinkInAddress(): void {
  if (!window.location.hash) return;
  history.replaceState(history.state, "", window.location.pathname + window.location.search);
}

/**
 * A session's page. Gets this device into the session (a stored ticket, the
 * code alone for a quick session, the secret of an end-to-end share link,
 * or a password), then shows it.
 */
export function SessionPage({ code }: { code: string }) {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  // Bumped by "Try again" to run the entry once more.
  const [attempt, setAttempt] = useState(0);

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
        // Asked even with a link: once the owner sets a password, the secret of
        // the link shared before opens nothing, and trying it counts as a wrong entry.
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
    // Entering must not run again when only the language changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` is left out on purpose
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
