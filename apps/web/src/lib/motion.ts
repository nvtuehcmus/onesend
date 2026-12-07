/**
 * Whether the visitor asked their system for less motion. Then the page moves
 * nothing it does not have to: styles.css stops its animations, and code
 * that animates from script asks here first.
 *
 * Read it in event handlers and effects, never while rendering: the public
 * pages are also rendered at build time, where there is no window.
 */
export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
