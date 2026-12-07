import { MAX_THUMB_BYTES, MAX_THUMB_PIXELS } from "@onesend/shared/protocol";

const QUALITIES = [0.82, 0.7, 0.55, 0.4, 0.25];

/** The size of a thumbnail of something this large: its longer side at most `MAX_THUMB_PIXELS`. */
export function thumbSize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, MAX_THUMB_PIXELS / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/** What is drawn on the canvas as a JPEG small enough for a thumbnail; null if it cannot be. */
export async function smallJpeg(canvas: HTMLCanvasElement): Promise<ArrayBuffer | null> {
  for (const quality of QUALITIES) {
    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, "image/jpeg", quality);
    });
    if (blob?.type !== "image/jpeg") return null;
    if (blob.size <= MAX_THUMB_BYTES) return blob.arrayBuffer();
  }
  return null;
}
