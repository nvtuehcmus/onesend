import { ApiErrorCode } from "@onesend/shared/contract";
import { isAcceptablePassword, sessionPath } from "@onesend/shared/protocol";
import { createSession } from "../../transfer";
import type { SessionMode } from "../../transfer";
import { useState } from "react";

import { track } from "../../lib/analytics";
import { api } from "../../lib/api";
import { argon2id } from "../../lib/argon2";
import { withBotCheck } from "../../lib/clearance";
import { useConfig } from "../../lib/config";
import { errorText, isApiError } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { activePassToken, refreshPass, usePass } from "../../lib/pass";
import { navigate } from "../../lib/router";
import { saveSession } from "../../lib/store";
import { handOver } from "../session/hand-over";

/** The most a session this device creates may hold, or null while that is not known. */
function useSessionLimit(): number | null {
  const config = useConfig();
  const pass = usePass();
  if (pass.status === "loading" || pass.status === "unknown") return null;
  if (pass.status === "ready" && pass.view.state === "active") {
    const { limits, storage } = pass.view;
    return Math.min(limits.maxSessionBytes, Math.max(0, storage.max - storage.used));
  }
  return config?.limits.maxSessionBytes ?? null;
}

/**
 * Sending from the start page: the files and the text gathered so far, how
 * others will get in, and the sending itself, which creates a session and
 * hands what was gathered to its page.
 */
export function useSend() {
  const { t } = useI18n();
  const [files, setFiles] = useState<readonly File[]>([]);
  const [text, setText] = useState("");
  // Password and end to end are chosen on purpose, among the options.
  const [mode, setMode] = useState<SessionMode["mode"]>("open");
  const [password, setPassword] = useState("");
  // Whoever enters only downloads and reads, unless the sender lets them edit.
  const [membersEdit, setMembersEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const limit = useSessionLimit();

  const hasText = text.trim() !== "";
  const size = files.reduce((total, file) => total + file.size, 0);
  const tooMuch = limit !== null && size > limit;
  const something = files.length > 0 || hasText;

  const send = async () => {
    if (busy || tooMuch || !something) return;
    setBusy(true);
    setError(null);
    // Only a password session carries the password.
    let chosen: SessionMode = { mode: "password", password };
    if (mode !== "password") chosen = { mode };
    try {
      const handle = await withBotCheck(() =>
        createSession(api, {
          ...chosen,
          membersEdit,
          argon2id,
          // With a key active here, the session gets the paid plan.
          passToken: activePassToken(),
        }),
      );
      // The creator is not a recipient, so the recipient notice is not shown to them.
      await saveSession(handle, true);
      handOver(handle.code, { files: [...files], text });
      // What kind of sending, never what: the session page that follows sends nothing.
      track("create_session", { mode, file_count: files.length, with_text: hasText });
      navigate(sessionPath(handle.code));
    } catch (failure) {
      // The key ran out or was signed out elsewhere: show where it stands now.
      if (
        isApiError(failure, ApiErrorCode.passExpired) ||
        isApiError(failure, ApiErrorCode.ticketInvalid)
      ) {
        void refreshPass();
      }
      setError(errorText(t, failure));
      setBusy(false);
    }
  };

  return {
    files,
    addFiles: (added: readonly File[]) => {
      setError(null);
      setFiles((current) => [...current, ...added]);
    },
    removeFile: (file: File) => setFiles((current) => current.filter((other) => other !== file)),
    text,
    setText,
    hasText,
    mode,
    setMode,
    password,
    setPassword,
    /** The password chosen is too short to protect anything. */
    weakPassword: mode === "password" && !isAcceptablePassword(password),
    membersEdit,
    setMembersEdit,
    /** Bytes of the files, and the most they may be; null while that is not known. */
    size,
    limit,
    tooMuch,
    /** There is something to send. */
    something,
    busy,
    error,
    setError,
    send,
  };
}

export type Send = ReturnType<typeof useSend>;
