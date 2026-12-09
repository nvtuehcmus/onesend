import type { DragEvent } from "react";
import { useRef, useState } from "react";

import { droppedFiles, pickFiles } from "../lib/file-handles";
import { useI18n } from "../lib/i18n";

export function DropZone({
  onFiles,
  highlighted = false,
  hint,
}: {
  onFiles: (files: File[]) => void;
  highlighted?: boolean;
  hint?: string;
}) {
  const { t } = useI18n();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    onFiles(droppedFiles(event.dataTransfer));
  };

  const choose = () => {
    if (!input.current) return;
    void pickFiles(input.current, true).then((files) => {
      if (files && files.length > 0) onFiles(files);
    });
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      onClick={choose}
      data-over={over || highlighted}
      className="slot-plate cursor-pointer"
    >
      <div aria-hidden className="slot" />
      <p className="mt-4">
        {t("files.drop")}{" "}
        <button
          type="button"
          className="font-semibold text-blue underline decoration-[1.5px] underline-offset-4 hover:decoration-2"
        >
          {t("files.choose")}
        </button>
      </p>
      <p className="mt-1 text-[0.8rem] text-balance text-ink-3">{hint ?? t("files.dropHint")}</p>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        data-testid="file-input"
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          onFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
    </div>
  );
}
