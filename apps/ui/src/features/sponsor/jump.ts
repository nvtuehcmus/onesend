export interface Point {
  x: number;
  y: number;
}

export function lookAt(eye: Point, pointer: Point, reach = 160): Point {
  const dx = pointer.x - eye.x;
  const dy = pointer.y - eye.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return { x: 0, y: 0 };
  const strength = Math.min(1, distance / reach);
  return { x: (dx / distance) * strength, y: (dy / distance) * strength };
}

export interface Size {
  width: number;
  height: number;
}

export interface Placement extends Point {
  scale: number;
}

export function placeOver(
  box: { left: number; top: number; width: number },
  size: Size,
): Placement {
  const scale = box.width / size.width;
  return { x: box.left + box.width / 2, y: box.top + (size.height * scale) / 2, scale };
}

export interface JumpOptions {
  size: Size;
  edge: number;
  behind: "start" | "end";
  steps?: number;
}

export interface Jump {
  puppy: Keyframe[];
  layer: Keyframe[];
}

const CROUCH = 0.16;
const LANDING = 0.84;

const LIFT = 64;

const CLEARANCE = 10;

const CROUCH_SQUASH = 0.1;
const LANDING_SQUASH = 0.09;
const STRETCH = 0.07;

const LEAN = 9;

export function jumpKeyframes(
  from: Placement,
  to: Placement,
  { size, edge, behind, steps = 30 }: JumpOptions,
): Jump {
  const half = size.height / 2;
  const dx = to.x - from.x;
  const lean = LEAN * Math.sign(dx) * Math.min(1, Math.abs(dx) / 120);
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
      const crouch = Math.sin((Math.PI / 2) * (time / CROUCH));
      squash = CROUCH_SQUASH * crouch;
      angle = lean * crouch;
    } else if (time < LANDING) {
      const u = (time - CROUCH) / (LANDING - CROUCH);
      x = from.x + dx * u;
      y = from.y + (to.y - from.y) * u - 4 * lift * u * (1 - u);
      scale = from.scale + (to.scale - from.scale) * u;
      angle = lean * Math.cos(Math.PI * u);
      squash = -STRETCH * (1 - 2 * u) ** 2;
    } else {
      const v = (time - LANDING) / (1 - LANDING);
      ({ x, y, scale } = to);
      angle = -lean * (1 - v);
      squash = LANDING_SQUASH * Math.sin(Math.PI * v);
    }
    const scaleX = scale * (1 + squash / 2);
    const scaleY = scale * (1 - squash);
    const middle = y + half * (scale - scaleY);
    puppy.push({
      offset: time,
      transform:
        `translate(${round(x - size.width / 2)}px, ${round(middle - half)}px) ` +
        `rotate(${round(angle)}deg) scale(${round(scaleX, 4)}, ${round(scaleY, 4)})`,
    });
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

function round(value: number, places = 2): number {
  const unit = 10 ** places;
  return Math.round(value * unit) / unit;
}
