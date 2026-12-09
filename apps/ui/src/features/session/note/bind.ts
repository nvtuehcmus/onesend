import type { SharedText, TextAnchor } from "../../../modules/transfer";
import { editBetween } from "../../../modules/transfer";

export interface BindingOptions {
  onChange?: (value: string) => void;
  onRefused?: () => void;
}

export function bindTextarea(
  textarea: HTMLTextAreaElement,
  text: SharedText,
  options: BindingOptions = {},
): () => void {
  let shown = text.value();
  textarea.value = shown;
  let anchors: [TextAnchor, TextAnchor] | null = null;
  let composing = false;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;

  const takeAnchors = () => {
    anchors = [text.anchor(textarea.selectionStart), text.anchor(textarea.selectionEnd)];
  };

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
    releaseTimer = setTimeout(() => {
      if (!composing) text.release();
    }, 0);
  };

  const stopBefore = text.beforeRemote(takeAnchors);
  const stopChange = text.onChange((local) => {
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
