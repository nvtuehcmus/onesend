import { VIEW_ORIGIN } from "../../config/origins";
import { deviceBudget } from "../../modules/transfer";
import { deviceHints } from "../../shared/lib/device";
import type { Preview, PreviewSupport } from "../../shared/lib/file-kind";
import { browserSupport, previewOf } from "../../shared/lib/file-kind";

const PDF_ROOM = 4;

let support: PreviewSupport | null = null;

export function showable(name: string, size: number): Preview | null {
  support ??= browserSupport(VIEW_ORIGIN !== "");
  const preview = previewOf(name, support);
  const room = deviceBudget(deviceHints());
  if (preview?.kind === "image" && size > room) return null;
  if (preview?.kind === "pdf" && size > PDF_ROOM * room) return null;
  return preview;
}
