import type { SessionView as View } from "@onesend/shared/contract";
import {
  generatePassword,
  isAcceptablePassword,
  MIN_PASSWORD_LENGTH,
} from "@onesend/shared/protocol";
import type { NewEntry, SessionHandle } from "../../transfer";
import { changeEntry, CurrentPasswordError } from "../../transfer";
import type { FormEvent } from "react";
import { useEffect, useState } from "react";

import {
  Alert,
  Button,
  Checkbox,
  CopyButton,
  Field,
  Modal,
  Spinner,
  TextInput,
} from "../../components/ui";
import { api } from "../../lib/api";
import { argon2id } from "../../lib/argon2";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";

/**
 * For the owner: how the session is set, and a dialog to change it, which holds
 * what the start page's options hold.
 */
export function SessionOptions({
  view,
  handle,
  onChanged,
}: {
  view: View;
  handle: SessionHandle;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  // The way in that was just chosen, until the dialog closes.
  const [chosen, setChosen] = useState<NewEntry | null>(null);
  const close = () => {
    setOpen(false);
    setChosen(null);
  };

  let others = t("send.set.readOnly");
  if (view.membersEdit) others = t("send.set.edit");
  return (
    <>
      <p data-testid="session-options" className="mt-3 text-[0.86rem] leading-snug text-ink-3">
        {t(`send.set.${view.kind}`)} · {others} ·{" "}
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="font-semibold text-blue underline decoration-[1.5px] underline-offset-4 hover:decoration-2"
        >
          {t("options.change")}
        </button>
      </p>
      <Modal
        open={open}
        title={t("options.title")}
        onClose={close}
        footer={
          <Button variant="secondary" onClick={close}>
            {t("common.close")}
          </Button>
        }
      >
        <div className="space-y-6 pt-1 text-ink">
          <MembersEdit view={view} handle={handle} onChanged={onChanged} />
          <div className="border-t border-rule pt-5">
            {chosen && <Chosen entry={chosen} />}
            {!chosen && (
              <EntryPassword
                view={view}
                handle={handle}
                onChosen={(entry) => {
                  setChosen(entry);
                  // Also when it was closed meanwhile: the password is shown nowhere else.
                  setOpen(true);
                  onChanged();
                }}
              />
            )}
          </div>
        </div>
      </Modal>
    </>
  );
}

/** Whether the others may edit. The box takes effect as it is ticked. */
function MembersEdit({
  view,
  handle,
  onChanged,
}: {
  view: View;
  handle: SessionHandle;
  onChanged: () => void;
}) {
  const { t } = useI18n();
  const [checked, setChecked] = useState(view.membersEdit);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Also changed from another page of the owner's.
  useEffect(() => setChecked(view.membersEdit), [view.membersEdit]);

  const change = (wanted: boolean) => {
    if (saving) return;
    setChecked(wanted);
    setSaving(true);
    setError(null);
    api
      .updateSession(handle.code, handle.ticket, { membersEdit: wanted })
      .then(onChanged, (failure: unknown) => {
        setChecked(!wanted);
        setError(errorText(t, failure));
      })
      .finally(() => setSaving(false));
  };

  let hint = t("send.membersEditOff");
  if (checked) hint = t("send.membersEditOn");
  return (
    <div className="space-y-3">
      <Checkbox
        name="members-edit"
        checked={checked}
        onChange={(event) => change(event.target.checked)}
        label={t("send.membersEdit")}
        hint={hint}
      />
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

/** Gives the session a password, or another one, or takes it away. */
function EntryPassword({
  view,
  handle,
  onChosen,
}: {
  view: View;
  handle: SessionHandle;
  onChosen: (entry: NewEntry) => void;
}) {
  const { t } = useI18n();
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasOne = view.kind === "password";

  const choose = async (entry: NewEntry) => {
    setBusy(true);
    setError(null);
    try {
      await changeEntry(api, handle, entry, { argon2id, currentPassword: current });
      onChosen(entry);
    } catch (failure) {
      if (failure instanceof CurrentPasswordError) setError(t("options.currentPasswordWrong"));
      else setError(errorText(t, failure));
      setBusy(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (isAcceptablePassword(password)) void choose({ mode: "password", password });
    else setError(t("create.passwordTooShort", { min: MIN_PASSWORD_LENGTH }));
  };

  let label = t("create.password");
  let action = t("options.setPassword");
  if (hasOne) {
    label = t("options.newPassword");
    action = t("options.changePassword");
  }
  let hint = t("options.passwordHint");
  if (view.kind === "open") hint = `${hint} ${t("options.passwordOpenHint")}`;
  if (view.kind === "link") hint = `${hint} ${t("options.passwordLinkHint")}`;
  const needsCurrent = hasOne && current === "";
  return (
    <form onSubmit={submit} className="space-y-5">
      {hasOne && (
        <Field label={t("options.currentPassword")} hint={t("options.currentPasswordHint")}>
          <TextInput
            name="current-password"
            type="password"
            autoComplete="off"
            value={current}
            onChange={(event) => setCurrent(event.target.value)}
          />
        </Field>
      )}
      <Field label={label} hint={hint}>
        <div className="flex items-stretch gap-2">
          <TextInput
            name="new-password"
            type="text"
            autoComplete="off"
            spellCheck={false}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="min-w-0 font-mono"
          />
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            onClick={() => setPassword(generatePassword())}
          >
            {t("create.generate")}
          </Button>
        </div>
      </Field>
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2.5">
        <Button type="submit" disabled={busy || needsCurrent || password === ""}>
          {busy && <Spinner />}
          {action}
        </Button>
        {hasOne && (
          <Button
            variant="secondary"
            disabled={busy || needsCurrent}
            onClick={() => void choose({ mode: "open" })}
          >
            {t("options.removePassword")}
          </Button>
        )}
      </div>
      {hasOne && <p className="text-[0.8rem] leading-snug text-ink-3">{t("options.removeHint")}</p>}
    </form>
  );
}

/** What was just chosen: a password, to be copied while it can be, or none. */
function Chosen({ entry }: { entry: NewEntry }) {
  const { t } = useI18n();
  if (entry.mode === "open") return <Alert tone="info">{t("options.passwordRemoved")}</Alert>;
  return (
    <Alert tone="info">
      <p>{t("options.passwordSet")}</p>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p data-testid="password-set" className="min-w-0 font-mono text-base break-all">
          {entry.password}
        </p>
        <CopyButton text={entry.password} label={t("share.copy")} copiedLabel={t("share.copied")} />
      </div>
    </Alert>
  );
}
