import { MAX_NOTE_TEXT_BYTES } from "@onesend/server/protocol";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import type { ServerNoteStatus, SharedText } from "../../../modules/transfer";
import { noteBytes } from "../../../modules/transfer";
import { CopyButton, cx, Icon } from "../../../shared/components/ui";
import { formatBytes } from "../../../shared/lib/format";
import type { Translate } from "../../../shared/lib/i18n";
import { useI18n } from "../../../shared/lib/i18n";
import { bindTextarea } from "./bind";

export interface NoteStatusLine {
  label: string;
  tone: "quiet" | "ok" | "warn";
  onlyWithText?: boolean;
}

export function serverStatusLine(t: Translate, status: ServerNoteStatus): NoteStatusLine {
  switch (status) {
    case "loading":
      return { label: t("note.loading"), tone: "quiet" };
    case "saving":
      return { label: t("note.saving"), tone: "quiet" };
    case "saved":
      return { label: t("note.saved"), tone: "ok", onlyWithText: true };
    case "offline":
      return { label: t("note.offline"), tone: "warn" };
    case "locked":
      return { label: t("note.locked"), tone: "warn" };
    case "refused":
      return { label: t("note.refused"), tone: "warn" };
    case "ended":
      return { label: t("note.ended"), tone: "warn" };
  }
}

export function lanStatusLine(t: Translate, connected: number): NoteStatusLine {
  if (connected > 0) return { label: t("note.lanPeers", { count: connected }), tone: "ok" };
  return { label: t("note.lanAlone"), tone: "quiet" };
}

const MAX_LINES = 18;

function fit(textarea: HTMLTextAreaElement | null): void {
  if (!textarea) return;
  const style = getComputedStyle(textarea);
  if (style.getPropertyValue("--pad-fill").trim() === "1") {
    textarea.style.height = "";
    return;
  }
  const line = parseFloat(style.lineHeight) || 28;
  const limit = line * MAX_LINES;
  textarea.style.height = "auto";
  textarea.style.flexGrow = "0";
  const height = Math.min(textarea.scrollHeight + 2, limit);
  textarea.style.flexGrow = "";
  textarea.style.height = `${height}px`;
}

export function NotePad({
  text,
  status,
  placeholder,
  hint,
  readOnly = false,
}: {
  text: SharedText;
  status: NoteStatusLine;
  placeholder: string;
  hint?: string;
  readOnly?: boolean;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(() => text.value());
  const [refused, setRefused] = useState(false);

  useEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;
    setValue(text.value());
    return bindTextarea(textarea, text, {
      onChange: (next) => {
        setValue(next);
        setRefused(false);
      },
      onRefused: () => setRefused(true),
    });
  }, [text]);

  useLayoutEffect(() => fit(ref.current), [value]);

  useEffect(() => {
    const onResize = () => fit(ref.current);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const left = MAX_NOTE_TEXT_BYTES - noteBytes(value);
  const showLeft = refused || left < MAX_NOTE_TEXT_BYTES / 5;
  const showStatus = !(status.onlyWithText && value === "");
  let statusColour: string;
  if (status.tone === "ok") statusColour = "text-blue";
  else if (status.tone === "warn") statusColour = "text-red-ink";
  else statusColour = "text-ink-3";
  let leftColour: string;
  let leftText: string;
  if (refused) {
    leftColour = "text-red-ink";
    leftText = t("note.tooLong", { max: formatBytes(MAX_NOTE_TEXT_BYTES, locale) });
  } else {
    leftColour = "text-ink-3";
    leftText = t("note.left", { left: formatBytes(Math.max(0, left), locale) });
  }

  return (
    <div data-testid="note" className="note">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <label htmlFor={id} className="caps text-ink-2">
          {t("note.label")}
        </label>
        <span
          data-testid="note-status"
          data-tone={status.tone}
          aria-live="polite"
          className={cx(
            "inline-flex items-center gap-1.5 font-mono text-[0.76rem] leading-none",
            statusColour,
          )}
        >
          {showStatus && status.tone === "ok" && <Icon name="check" className="size-3.5" />}
          {showStatus && status.label}
        </span>
      </div>
      <textarea
        id={id}
        ref={ref}
        name="note"
        rows={5}
        readOnly={readOnly}
        spellCheck={false}
        autoComplete="off"
        placeholder={placeholder}
        data-testid="note-text"
        className="pad mt-2"
      />
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
        <CopyButton
          text={value}
          label={t("note.copy")}
          copiedLabel={t("note.copied")}
          disabled={value === ""}
        />
        {showLeft && (
          <span data-testid="note-left" className={cx("font-mono text-[0.76rem]", leftColour)}>
            {leftText}
          </span>
        )}
        {hint && <p className="text-[0.8rem] leading-snug text-ink-3">{hint}</p>}
      </div>
    </div>
  );
}
