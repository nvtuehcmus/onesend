import type { Bytes } from "@onesend/shared/protocol";
import { MAX_THUMB_PIXELS } from "@onesend/shared/protocol";

/**
 * The address an `<img>` can show a thumbnail at. Null for one that is no
 * picture, or is larger than a thumbnail may be: its size is known before it
 * is decoded, so that a few bytes cannot make the page draw a huge picture.
 */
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
