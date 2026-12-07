/*
 * The arithmetic of the support button's motion, apart from the page so that
 * it can be tested: where the puppy's eyes look, and the jump that takes it
 * from behind the sheet to its seat on the support dialog, and home again.
 */

/** A point in the window, in CSS pixels from its top left corner. */
export interface Point {
  x: number;
  y: number;
}

/**
 * How far the eyes at `eye` turn toward `pointer`: a direction whose length
 * grows with the distance up to 1 at `reach` pixels, so that the eyes look
 * straight ahead at a pointer right on them and fully aside at one far away.
 */
export function lookAt(eye: Point, pointer: Point, reach = 160): Point {
  const dx = pointer.x - eye.x;
  const dy = pointer.y - eye.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return { x: 0, y: 0 };
  const strength = Math.min(1, distance / reach);
  return { x: (dx / distance) * strength, y: (dy / distance) * strength };
}

/** How big a drawing is, in its own units. */
export interface Size {
  width: number;
  height: number;
}

/**
 * Where the whole puppy is drawn: the middle of its drawing, in the window,
 * and how many CSS pixels one of its units takes.
 */
export interface Placement extends Point {
  scale: number;
}

/** The placement that draws a drawing of `size` as wide as `box`, from the box's top down. */
export function placeOver(
  box: { left: number; top: number; width: number },
  size: Size,
): Placement {
  const scale = box.width / size.width;
  return { x: box.left + box.width / 2, y: box.top + (size.height * scale) / 2, scale };
}

export interface JumpOptions {
  /** The size of the puppy's drawing, in its units. The element is that many pixels, at the window's top left. */
  size: Size;
  /** Where the top edge of the sheet is in the window: below it, the puppy is behind the sheet. */
  edge: number;
  /** Which end of the jump is behind the sheet: the start, as it comes out, or the end, as it goes home. */
  behind: "start" | "end";
  /** How many steps the jump is drawn in: enough for its curve to look smooth. */
  steps?: number;
}

export interface Jump {
  /** For the puppy: where it is, how it leans, and how it squashes and stretches. */
  puppy: Keyframe[];
  /** For the layer it jumps in, the size of the window: while it is behind the sheet, what is below the edge is cut away. */
  layer: Keyframe[];
}

/** It crouches over the first part of the jump, and lands over the last. */
const CROUCH = 0.16;
const LANDING = 0.84;

/** How high it jumps at least, in pixels above the straight line between the ends. */
const LIFT = 64;

/** How far its feet clear the sheet's edge, in pixels, at the top of a jump that has to clear it. */
const CLEARANCE = 10;

/** How much it squashes crouching and landing, and stretches in the air, as a fraction of its height. */
const CROUCH_SQUASH = 0.1;
const LANDING_SQUASH = 0.09;
const STRETCH = 0.07;

/** How far it leans into a long jump, in degrees. */
const LEAN = 9;

/**
 * The keyframes of the puppy's jump from `from` to `to`, to be played
 * linearly: the keyframes carry the timing. It crouches, springs up along a
 * parabola, as anything thrown does, leaning into the jump, and lands with
 * a squash. It always clears the sheet's edge, and the layer's keyframes cut
 * away what is below the edge while it is behind the sheet: until it is all
 * above the edge, coming out, and from the last moment it is all above it,
 * going home. Both ends are drawn upright and unsquashed, so that the drawing
 * it takes the place of, or gives its place to, matches it exactly.
 */
export function jumpKeyframes(
  from: Placement,
  to: Placement,
  { size, edge, behind, steps = 30 }: JumpOptions,
): Jump {
  const half = size.height / 2;
  const dx = to.x - from.x;
  const lean = LEAN * Math.sign(dx) * Math.min(1, Math.abs(dx) / 120);
  // Halfway along the straight line, its feet are this far below the edge.
  const below = (from.y + to.y) / 2 + (half * (from.scale + to.scale)) / 2 - edge;
  const lift = Math.max(LIFT, 0.3 * Math.abs(dx), below + CLEARANCE);

  const puppy: Keyframe[] = [];
  const clear: boolean[] = [];
  for (let step = 0; step <= steps; step++) {
    const time = step / steps;
    let { x, y, scale } = from;
    let angle: number;
    let squash: number;
    if (time <= CROUCH) {
      // Crouching to spring, it leans into the jump.
      const crouch = Math.sin((Math.PI / 2) * (time / CROUCH));
      squash = CROUCH_SQUASH * crouch;
      angle = lean * crouch;
    } else if (time < LANDING) {
      const u = (time - CROUCH) / (LANDING - CROUCH);
      x = from.x + dx * u;
      y = from.y + (to.y - from.y) * u - 4 * lift * u * (1 - u);
      scale = from.scale + (to.scale - from.scale) * u;
      // Forward as it leaves, level at the top, back as it comes down; stretched but at the top.
      angle = lean * Math.cos(Math.PI * u);
      squash = -STRETCH * (1 - 2 * u) ** 2;
    } else {
      const v = (time - LANDING) / (1 - LANDING);
      ({ x, y, scale } = to);
      angle = -lean * (1 - v);
      squash = LANDING_SQUASH * Math.sin(Math.PI * v);
    }
    // Squashed (or, below 0, stretched) with its feet where they are.
    const scaleX = scale * (1 + squash / 2);
    const scaleY = scale * (1 - squash);
    const middle = y + half * (scale - scaleY);
    puppy.push({
      offset: time,
      transform:
        `translate(${round(x - size.width / 2)}px, ${round(middle - half)}px) ` +
        `rotate(${round(angle)}deg) scale(${round(scaleX, 4)}, ${round(scaleY, 4)})`,
    });
    // Its lowest point, tilted: a bottom corner of its drawing.
    const radians = (Math.abs(angle) * Math.PI) / 180;
    const lowest =
      middle + half * scaleY * Math.cos(radians) + (size.width / 2) * scaleX * Math.sin(radians);
    clear.push(lowest <= edge);
  }

  return {
    puppy,
    layer: cutKeyframes(`inset(0px 0px calc(100% - ${round(edge)}px) 0px)`, behind, clear),
  };
}

/**
 * The layer's clip, `cut` while the puppy is behind the sheet and none
 * otherwise: up to the first step at which it is clear of the edge, coming
 * out, and from the last, going home. Two keyframes at that step switch the
 * clip at once. A jump that never clears the edge keeps the cut the whole way.
 */
function cutKeyframes(cut: string, behind: "start" | "end", clear: boolean[]): Keyframe[] {
  const steps = clear.length - 1;
  let at = clear.indexOf(true);
  let before = cut;
  let after = "none";
  if (behind === "end") {
    at = clear.lastIndexOf(true);
    before = "none";
    after = cut;
  }
  if (at < 0) {
    return [
      { offset: 0, clipPath: cut },
      { offset: 1, clipPath: cut },
    ];
  }
  const time = at / steps;
  return [
    { offset: 0, clipPath: before },
    { offset: time, clipPath: before },
    { offset: time, clipPath: after },
    { offset: 1, clipPath: after },
  ];
}

/** Rounded to `places` decimals: pixels and degrees to 2, scales to 4, for a seat a hundred pixels wide. */
function round(value: number, places = 2): number {
  const unit = 10 ** places;
  return Math.round(value * unit) / unit;
}
