import type { Bytes } from "@onesend/server/protocol";
import { MAX_THUMB_PIXELS } from "@onesend/server/protocol";

export async function showThumb(jpeg: Bytes): Promise<string | null> {
  const url = URL.createObjectURL(new Blob([jpeg], { type: "image/jpeg" }));
  const image = new Image();
  const fits = await new Promise<boolean>((resolve) => {
    image.onload = () => {
      resolve(Math.max(image.naturalWidth, image.naturalHeight) <= MAX_THUMB_PIXELS);
    };
    image.onerror = () => resolve(false);
    image.src = url;
  });
  if (fits) return url;
  URL.revokeObjectURL(url);
  return null;
}
