import { MAX_THUMB_PIXELS } from "@onesend/shared/protocol";
import type { PDFPageProxy } from "pdfjs-dist";

import { smallJpeg } from "../lib/small-jpeg";

/** A page as a thumbnail; null if none can be made. */
export async function pictureOf(page: PDFPageProxy): Promise<ArrayBuffer | null> {
  const own = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: MAX_THUMB_PIXELS / Math.max(own.width, own.height) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.min(MAX_THUMB_PIXELS, Math.round(viewport.width)));
  canvas.height = Math.max(1, Math.min(MAX_THUMB_PIXELS, Math.round(viewport.height)));
  // As for printing: a page drawn for the screen waits for the screen, and this frame is on none.
  await page.render({ canvas, viewport, intent: "print" }).promise;
  return smallJpeg(canvas);
}
