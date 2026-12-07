import { MAX_NOTE_TEXT_BYTES } from "@onesend/shared/protocol";
import type { ServerNoteStatus, SharedText } from "../../../transfer";
import { noteBytes } from "../../../transfer";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";

import { CopyButton, cx, Icon } from "../../../components/ui";
import { formatBytes } from "../../../lib/format";
import type { Translate } from "../../../lib/i18n";
import { useI18n } from "../../../lib/i18n";
import { bindTextarea } from "./bind";

/** How the note stands, in a few words, and whether it is something to act on. */
export interface NoteStatusLine {
  label: string;
  tone: "quiet" | "ok" | "warn";
  /** Not worth saying while the note is empty ("Saved" with nothing written). */
  onlyWithText?: boolean;
}

/** What to say about the server note. */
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

/** What to say about the local-network note: how many devices it is kept in step with. */
export function lanStatusLine(t: Translate, connected: number): NoteStatusLine {
  if (connected > 0) return { label: t("note.lanPeers", { count: connected }), tone: "ok" };
  return { label: t("note.lanAlone"), tone: "quiet" };
}

/** Lines the pad shows before it scrolls. */
const MAX_LINES = 18;

/**
 * Grows the pad with its text, up to `MAX_LINES`, unless the layout gives it
 * a fixed space to fill instead (`--pad-fill: 1` in `styles.css`).
 */
function fit(textarea: HTMLTextAreaElement | null): void {
  if (!textarea) return;
  const style = getComputedStyle(textarea);
  if (style.getPropertyValue("--pad-fill").trim() === "1") {
    textarea.style.height = "";
    return;
  }
  const line = parseFloat(style.lineHeight) || 28;
  const limit = line * MAX_LINES;
  // Measured by its text alone, without the room the layout has left over for it.
  textarea.style.height = "auto";
  textarea.style.flexGrow = "0";
  const height = Math.min(textarea.scrollHeight + 2, limit);
  textarea.style.flexGrow = "";
  textarea.style.height = `${height}px`;
}

/**
 * The shared note: a ruled writing pad every device of the session writes
 * on. What is typed is saved as it is typed; there is no send button.
 */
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
            // Kept as short as the label beside it, so this row lines up with its neighbours.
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
      {/* The button comes first: the other end of this row is where the chat's dog sits. */}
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
