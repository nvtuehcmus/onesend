import { generatePassword, MIN_PASSWORD_LENGTH } from "@onesend/shared/protocol";
import type { SessionMode } from "../../transfer";
import { Fragment, useRef, useState } from "react";

import { TabPanel, Tabs } from "../../components/Tabs";
import { Alert, Button, Checkbox, cx, Field, Icon, Spinner, TextInput } from "../../components/ui";
import { useConfig } from "../../lib/config";
import { carriesFiles, droppedFiles } from "../../lib/file-handles";
import { formatBytes, formatDuration } from "../../lib/format";
import { durationUnits, useI18n } from "../../lib/i18n";
import { usePass } from "../../lib/pass";
import { DropZone } from "../session/parts";
import type { SellingConfig } from "../upgrade/parts";
import { UpgradeDialog } from "../upgrade/UpgradeDialog";
import type { Send } from "./use-send";

type What = "file" | "text";

/** The ways into a session to choose from. With neither, it is quick (`open`), the default. */
const MODES = ["password", "link"] as const satisfies readonly SessionMode["mode"][];

/**
 * Sending: files or text, one of them shown at a time. What was chosen waits
 * in a list until the person presses Send.
 */
export function SendForm({ send }: { send: Send }) {
  const { t } = useI18n();
  const [what, setWhat] = useState<What>("file");
  // Files held anywhere over the form: the letter slot opens for them.
  const [dragging, setDragging] = useState(false);
  const options = useRef<HTMLDetailsElement>(null);
  const password = useRef<HTMLInputElement>(null);

  const addFiles = (files: File[]) => {
    if (files.length === 0) return;
    send.addFiles(files);
    setWhat("file");
  };

  let membersEditHint = t("send.membersEditOff");
  if (send.membersEdit) membersEditHint = t("send.membersEditOn");

  const tickMode = (mode: SessionMode["mode"], ticked: boolean) => {
    if (ticked) send.setMode(mode);
    else send.setMode("open");
  };

  const submit = () => {
    if (send.weakPassword) {
      send.setError(t("create.passwordTooShort", { min: MIN_PASSWORD_LENGTH }));
      // The field may be folded away.
      if (options.current) options.current.open = true;
      password.current?.focus();
      return;
    }
    void send.send();
  };

  return (
    <div
      className="space-y-4"
      onDragOver={(event) => {
        if (!carriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        setDragging(false);
        if (!carriesFiles(event.dataTransfer)) return;
        event.preventDefault();
        addFiles(droppedFiles(event.dataTransfer));
      }}
    >
      <Tabs<What>
        set="what"
        label={t("send.what")}
        small
        tabs={[
          { id: "file", label: t("send.file") },
          { id: "text", label: t("send.text") },
        ]}
        value={what}
        onPick={setWhat}
      />
      <TabPanel set="what" id="file" value={what}>
        <DropZone onFiles={addFiles} highlighted={dragging} />
      </TabPanel>
      <TabPanel set="what" id="text" value={what}>
        <label htmlFor="send-text" className="sr-only">
          {t("send.text")}
        </label>
        <textarea
          id="send-text"
          name="send-text"
          rows={6}
          spellCheck={false}
          autoComplete="off"
          value={send.text}
          placeholder={t("send.typeText")}
          onChange={(event) => send.setText(event.target.value)}
          // A class, not a style attribute: this page is prerendered, and the
          // page's policy refuses style attributes written in its HTML.
          className="pad [--pad-lines:6]"
        />
      </TabPanel>

      <Chosen send={send} what={what} onEditText={() => setWhat("text")} />
      {send.tooMuch && <TooMuch max={send.limit ?? 0} />}

      {/* Open to start with; after that, as the person leaves it. */}
      <details ref={options} className="fold" open>
        <summary>
          <span className="caps text-ink-2">{t("send.options")}</span>
          <OptionsSet send={send} />
        </summary>
        <div className="grid gap-x-8 gap-y-4 pt-2 pb-4 md:grid-cols-3">
          {/* At most one of them: ticking one takes the tick out of the other. */}
          {MODES.map((mode) => (
            <Fragment key={mode}>
              <Checkbox
                name="mode"
                value={mode}
                checked={send.mode === mode}
                onChange={(event) => tickMode(mode, event.target.checked)}
                label={t(`send.mode.${mode}`)}
                hint={t(`send.mode.${mode}Hint`)}
              />
              {mode === "password" && send.mode === "password" && (
                // Under its box; under the whole row, where the boxes stand in one.
                <div className="pl-[2.025rem] md:order-last md:col-span-3 md:max-w-[34rem]">
                  <Field label={t("create.password")} hint={t("send.passwordHint")}>
                    <div className="flex items-stretch gap-2">
                      <TextInput
                        ref={password}
                        name="password"
                        type="text"
                        autoComplete="off"
                        spellCheck={false}
                        value={send.password}
                        onChange={(event) => send.setPassword(event.target.value)}
                        className="min-w-0 font-mono"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        className="shrink-0"
                        onClick={() => send.setPassword(generatePassword())}
                      >
                        {t("create.generate")}
                      </Button>
                    </div>
                  </Field>
                </div>
              )}
            </Fragment>
          ))}
          <Checkbox
            name="members-edit"
            checked={send.membersEdit}
            onChange={(event) => send.setMembersEdit(event.target.checked)}
            label={t("send.membersEdit")}
            hint={membersEditHint}
          />
        </div>
      </details>
      {send.error && <Alert>{send.error}</Alert>}

      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <FreeLimits />
        <Button
          disabled={send.busy || send.tooMuch || !send.something}
          onClick={submit}
          className="ml-auto w-full sm:w-auto sm:min-w-40"
        >
          {send.busy && <Spinner />}
          {send.busy && t("send.working")}
          {!send.busy && t("send.submit")}
          {!send.busy && <Icon name="forward" />}
        </Button>
      </div>
    </div>
  );
}

/** How the options are set, written on their fold while it is closed. */
function OptionsSet({ send }: { send: Send }) {
  const { t } = useI18n();
  let others = t("send.set.readOnly");
  if (send.membersEdit) others = t("send.set.edit");
  return (
    <span className="fold-set min-w-0 text-[0.86rem] leading-snug text-ink-3">
      {t(`send.set.${send.mode}`)} · {others}
    </span>
  );
}

/**
 * What will be sent: the files, each with a way to take it out again, and the
 * text while its box is not the one shown.
 */
function Chosen({ send, what, onEditText }: { send: Send; what: What; onEditText: () => void }) {
  const { t, locale } = useI18n();
  const { files } = send;
  const showText = send.hasText && what !== "text";
  if (files.length === 0 && !showText) return null;

  let count = t("send.files", { count: files.length });
  if (files.length === 1) count = t("send.oneFile");
  let size = formatBytes(send.size, locale);
  if (send.limit !== null) size = `${size} / ${formatBytes(send.limit, locale)}`;
  return (
    <div data-testid="chosen">
      <div className="flex items-baseline justify-between gap-4">
        <p className="caps text-ink-2">{t("send.chosen")}</p>
        {files.length > 0 && (
          <p
            className={cx(
              "font-mono text-[0.8rem]",
              send.tooMuch && "text-red-ink",
              !send.tooMuch && "text-ink-3",
            )}
          >
            {count} · {size}
          </p>
        )}
      </div>
      {/* A long list scrolls in itself, so that the button below stays near. */}
      <ul className="mt-2 max-h-[17.5rem] overflow-y-auto border-t border-rule">
        {files.map((file, index) => (
          <li
            // Two files can have the same name, so a row is known by its place.
            key={index}
            data-testid="chosen-file"
            className="grid grid-cols-[1.9rem_minmax(0,1fr)_auto] items-center gap-x-2 border-b border-rule py-1.5"
          >
            <span aria-hidden className="font-mono text-[0.8rem] text-ink-3">
              {String(index + 1).padStart(2, "0")}
            </span>
            <p className="flex min-w-0 items-baseline gap-3">
              <span className="truncate font-medium" title={file.name}>
                {file.name}
              </span>
              <span className="shrink-0 font-mono text-[0.76rem] text-ink-3">
                {formatBytes(file.size, locale)}
              </span>
            </p>
            <Button
              variant="ghost"
              size="sm"
              aria-label={t("send.remove", { name: file.name })}
              onClick={() => send.removeFile(file)}
            >
              <Icon name="close" />
            </Button>
          </li>
        ))}
        {showText && (
          <li
            data-testid="chosen-text"
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 border-b border-rule py-1.5"
          >
            <p className="flex min-w-0 items-baseline gap-3">
              <span className="caps shrink-0 text-ink-2">{t("send.text")}</span>
              <span className="truncate font-mono text-[0.8rem] text-ink-3">
                {send.text.trim().slice(0, 200)}
              </span>
            </p>
            <Button variant="ghost" size="sm" onClick={onEditText}>
              {t("send.editText")}
            </Button>
          </li>
        )}
      </ul>
    </div>
  );
}

/** More files than one session holds: what to do about it, and the plan that holds more. */
function TooMuch({ max }: { max: number }) {
  const { t, locale } = useI18n();
  const config = useConfig();
  const pass = usePass();
  const [upgrading, setUpgrading] = useState(false);
  const free = pass.status !== "ready" || pass.view.state !== "active";
  return (
    <Alert>
      {t("send.tooMuch", { max: formatBytes(max, locale) })}
      {free && config?.upgrade && (
        <>
          {" "}
          <button
            type="button"
            onClick={() => setUpgrading(true)}
            className="font-semibold underline decoration-[1.5px] underline-offset-4 hover:decoration-2"
          >
            {t("upgrade.button")}
          </button>
        </>
      )}
      {upgrading && (
        <UpgradeDialog config={config as SellingConfig} onClose={() => setUpgrading(false)} />
      )}
    </Alert>
  );
}

/**
 * What a session without a key may hold, and what may be sent free each day,
 * as the server enforces it. A device with an active key is not held to it,
 * so it does not see it; while the key is still being checked, nothing shows.
 */
function FreeLimits() {
  const { t, locale } = useI18n();
  const config = useConfig();
  const pass = usePass();
  if (!config || pass.status === "loading" || pass.status === "unknown") return null;
  if (pass.status === "ready" && pass.view.state === "active") return null;
  const size = (value: number) => formatBytes(value, locale);
  return (
    <p data-testid="free-limits" className="max-w-[30rem] text-[0.8rem] leading-snug text-ink-3">
      {t("send.free", {
        session: size(config.limits.maxSessionBytes),
        time: formatDuration(config.ttlSeconds * 1000, durationUnits(t)),
        network: size(config.freeDaily.networkBytes),
      })}
    </p>
  );
}
