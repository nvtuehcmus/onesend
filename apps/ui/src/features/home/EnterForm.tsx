import { formatSessionCode, normalizeSessionCode } from "@onesend/server/protocol";
import type { FormEvent, RefObject } from "react";
import { useState } from "react";

import type { SessionHandle } from "../../modules/transfer";
import { accessKind, LinkRequiredError } from "../../modules/transfer";
import { Alert, Button, Field, Icon, Spinner, TextInput } from "../../shared/components/ui";
import { api } from "../../shared/lib/api";
import { argon2id } from "../../shared/lib/argon2";
import { enterHere } from "../../shared/lib/enter";
import { errorText } from "../../shared/lib/errors";
import { useI18n } from "../../shared/lib/i18n";
import { loadSession } from "../../shared/lib/store";

export function EnterForm({
  code: fixedCode,
  codeField,
  submitLabel,
  onEntered,
}: {
  code?: string;
  codeField?: RefObject<HTMLInputElement | null>;
  submitLabel?: string;
  onEntered: (handle: SessionHandle) => void;
}) {
  const { t } = useI18n();
  const [codeText, setCodeText] = useState(() => {
    if (fixedCode) return formatSessionCode(fixedCode);
    return "";
  });
  const [password, setPassword] = useState("");
  const [step, setStep] = useState<"code" | "password" | "link-only">(() => {
    if (fixedCode) return "password";
    return "code";
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const code = fixedCode ?? normalizeSessionCode(codeText);
    if (!code) {
      setError(t("enter.invalidCode"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (step === "code") {
        const held = await loadSession(code).catch(() => null);
        if (held) {
          onEntered(held.handle);
          return;
        }
        const kind = await accessKind(api, code);
        if (kind === "open") onEntered(await enterHere(code, { open: true }));
        else if (kind === "password") setStep("password");
        else setStep("link-only");
        return;
      }
      onEntered(await enterHere(code, { password, argon2id }));
    } catch (failure) {
      if (failure instanceof LinkRequiredError) setStep("link-only");
      else setError(errorText(t, failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="space-y-5">
      {!fixedCode && (
        <Field label={t("enter.code")}>
          <span className="@container block">
            <input
              ref={codeField}
              name="code"
              inputMode="numeric"
              autoComplete="off"
              placeholder="0000 0000"
              maxLength={9}
              value={codeText}
              onChange={(event) => {
                const digits = event.target.value.replace(/\D/g, "").slice(0, 8);
                if (digits.length > 4) setCodeText(`${digits.slice(0, 4)} ${digits.slice(4)}`);
                else setCodeText(digits);
                setStep("code");
                setError(null);
              }}
              className="comb"
            />
          </span>
        </Field>
      )}

      {step === "password" && (
        <Field label={t("enter.password")}>
          <TextInput
            name="password"
            type="password"
            autoComplete="off"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </Field>
      )}

      {step === "link-only" && <Alert tone="info">{t("enter.linkOnly")}</Alert>}
      {error && <Alert>{error}</Alert>}

      {step !== "link-only" && (
        <Button
          type="submit"
          disabled={busy || (step === "password" && password.length === 0)}
          className="w-full sm:w-auto sm:min-w-40"
        >
          {busy && <Spinner />}
          {busy && t("enter.working")}
          {!busy && (submitLabel ?? t("enter.submit"))}
          {!busy && <Icon name="forward" />}
        </Button>
      )}
    </form>
  );
}
