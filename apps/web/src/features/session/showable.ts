import { deviceHints } from "../../lib/device";
import type { Preview, PreviewSupport } from "../../lib/file-kind";
import { browserSupport, previewOf } from "../../lib/file-kind";
import { deviceBudget } from "../../transfer";
import { VIEW_ORIGIN } from "../../view/origin";

/** A PDF may be this much larger than an image: little of it is read. */
const PDF_ROOM = 4;

let support: PreviewSupport | null = null;

/** How this device shows a file of this name and size; null when it cannot. */
export function showable(name: string, size: number): Preview | null {
  support ??= browserSupport(VIEW_ORIGIN !== "");
  const preview = previewOf(name, support);
  const room = deviceBudget(deviceHints());
  // An image is opened whole, in memory. A PDF is read in parts, but room is set aside for all of it.
  if (preview?.kind === "image" && size > room) return null;
  if (preview?.kind === "pdf" && size > PDF_ROOM * room) return null;
  return preview;
}
