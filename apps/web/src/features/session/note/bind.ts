import type { SharedText, TextAnchor } from "../../../transfer";
import { editBetween } from "../../../transfer";

export interface BindingOptions {
  /** The text changed, here or on another device. */
  onChange?: (value: string) => void;
  /** An edit would have grown the note past what it holds, and was taken back. */
  onRefused?: () => void;
}

/**
 * Binds a textarea to a shared text, both ways, without React in between.
 *
 * The textarea and the text change in the same task, so a keystroke is always
 * measured against the value the text has: an edit from another device can
 * never slip in between and shift where a local edit lands. When another
 * device's edit arrives, the caret and the selection keep their place in the
 * text around them.
 *
 * While an input method composes (Vietnamese Telex, for example), edits from
 * elsewhere wait, so the word being composed is never changed under it.
 * Undo and redo take back this device's own edits only.
 *
 * Returns the function that undoes the binding.
 */
export function bindTextarea(
  textarea: HTMLTextAreaElement,
  text: SharedText,
  options: BindingOptions = {},
): () => void {
  /** What the textarea showed after the last change the text knows of. */
  let shown = text.value();
  textarea.value = shown;
  let anchors: [TextAnchor, TextAnchor] | null = null;
  let composing = false;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;

  const takeAnchors = () => {
    anchors = [text.anchor(textarea.selectionStart), text.anchor(textarea.selectionEnd)];
  };

  /** Shows the text as it is now, keeping the selection where it was in it. */
  const render = () => {
    const value = text.value();
    if (value !== textarea.value) {
      const focused = document.activeElement === textarea;
      const direction = textarea.selectionDirection;
      const scrollTop = textarea.scrollTop;
      textarea.value = value;
      textarea.scrollTop = scrollTop;
      if (focused && anchors) {
        const start = text.resolve(anchors[0]) ?? value.length;
        const end = text.resolve(anchors[1]) ?? start;
        textarea.setSelectionRange(Math.min(start, end), Math.max(start, end), direction);
      }
    }
    shown = value;
    options.onChange?.(value);
  };

  const onInput = () => {
    const after = textarea.value;
    if (after === shown) return;
    if (!text.accepts(after)) {
      // Take the edit back and leave the caret where the edit began.
      const caret = Math.max(0, textarea.selectionEnd - (after.length - shown.length));
      textarea.value = shown;
      textarea.setSelectionRange(caret, caret);
      options.onRefused?.();
      return;
    }
    const edit = editBetween(shown, after, textarea.selectionEnd);
    shown = after;
    if (edit) text.edit(edit);
    options.onChange?.(after);
  };

  const undoOrRedo = (undo: boolean) => {
    takeAnchors();
    if (undo) text.undoLast();
    else text.redoLast();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (composing || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
    const key = event.key.toLowerCase();
    const undo = key === "z" && !event.shiftKey;
    const redo = (key === "z" && event.shiftKey) || (key === "y" && event.ctrlKey);
    if (!undo && !redo) return;
    event.preventDefault();
    undoOrRedo(undo);
  };

  // Undo from a menu (Edit, or the context menu) arrives as `beforeinput`.
  const onBeforeInput = (event: InputEvent) => {
    if (event.inputType !== "historyUndo" && event.inputType !== "historyRedo") return;
    event.preventDefault();
    undoOrRedo(event.inputType === "historyUndo");
  };

  const onCompositionStart = () => {
    composing = true;
    clearTimeout(releaseTimer);
    text.hold();
  };

  const onCompositionEnd = () => {
    composing = false;
    // Some browsers send the composition's last input after this event: let it land first.
    releaseTimer = setTimeout(() => {
      if (!composing) text.release();
    }, 0);
  };

  const stopBefore = text.beforeRemote(takeAnchors);
  const stopChange = text.onChange((local) => {
    // A local change came from this textarea, which already shows it.
    if (!local) render();
  });
  textarea.addEventListener("input", onInput);
  textarea.addEventListener("keydown", onKeyDown);
  textarea.addEventListener("beforeinput", onBeforeInput);
  textarea.addEventListener("compositionstart", onCompositionStart);
  textarea.addEventListener("compositionend", onCompositionEnd);

  return () => {
    clearTimeout(releaseTimer);
    if (composing) text.release();
    stopBefore();
    stopChange();
    textarea.removeEventListener("input", onInput);
    textarea.removeEventListener("keydown", onKeyDown);
    textarea.removeEventListener("beforeinput", onBeforeInput);
    textarea.removeEventListener("compositionstart", onCompositionStart);
    textarea.removeEventListener("compositionend", onCompositionEnd);
  };
}
