/** onesend.click's viewer lets no other site show it. */
const APP = "https://onesend.click";
const VIEW = "https://view.onesend.click";

/**
 * Where PDFs are drawn: the viewer's own origin (apps/view), which the app
 * shows in a frame. pdf.js runs there and nowhere on the app's origin, so a
 * flaw in it reaches the one PDF it draws and nothing the app holds.
 *
 * An instance elsewhere, a local one too, has one if the build names it in
 * VITE_VIEW_ORIGIN. Where it is empty, no PDF is shown.
 */
export const VIEW_ORIGIN: string = chosen();

function chosen(): string {
  const set = import.meta.env.VITE_VIEW_ORIGIN as string | undefined;
  if (set !== undefined) return set;
  if (import.meta.env.DEV) return "";
  // The build, which writes the viewer into the pages' policy, is at no address.
  if (typeof location !== "undefined" && location.origin !== APP) return "";
  return VIEW;
}
