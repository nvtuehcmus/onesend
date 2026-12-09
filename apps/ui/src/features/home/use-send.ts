import { ApiErrorCode } from "@onesend/server/contract";
import { isAcceptablePassword, sessionPath } from "@onesend/server/protocol";
import { useState } from "react";

import type { SessionMode } from "../../modules/transfer";
import { createSession } from "../../modules/transfer";
import { track } from "../../shared/lib/analytics";
import { api } from "../../shared/lib/api";
import { argon2id } from "../../shared/lib/argon2";
import { withBotCheck } from "../../shared/lib/clearance";
import { useConfig } from "../../shared/lib/config";
import { errorText, isApiError } from "../../shared/lib/errors";
import { useI18n } from "../../shared/lib/i18n";
import { activePassToken, refreshPass, usePass } from "../../shared/lib/pass";
import { navigate } from "../../shared/lib/router";
import { saveSession } from "../../shared/lib/store";
import { handOver } from "../session/hand-over";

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

export function useSend() {
  const { t } = useI18n();
  const [files, setFiles] = useState<readonly File[]>([]);
  const [text, setText] = useState("");
  const [mode, setMode] = useState<SessionMode["mode"]>("open");
  const [password, setPassword] = useState("");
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
    let chosen: SessionMode = { mode: "password", password };
    if (mode !== "password") chosen = { mode };
    try {
      const handle = await withBotCheck(() =>
        createSession(api, {
          ...chosen,
          membersEdit,
          argon2id,
          passToken: activePassToken(),
        }),
      );
      await saveSession(handle, true);
      handOver(handle.code, { files: [...files], text });
      track("create_session", { mode, file_count: files.length, with_text: hasText });
      navigate(sessionPath(handle.code));
    } catch (failure) {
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
    weakPassword: mode === "password" && !isAcceptablePassword(password),
    membersEdit,
    setMembersEdit,
    size,
    limit,
    tooMuch,
    something,
    busy,
    error,
    setError,
    send,
  };
}

export type Send = ReturnType<typeof useSend>;
