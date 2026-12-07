import { describe, expect, it } from "vitest";

import type { Placement } from "../jump";
import { jumpKeyframes, lookAt, placeOver } from "../jump";

const SIZE = { width: 120, height: 132 };

/** The parts of a keyframe's transform, as jumpKeyframes writes it, in the window. */
function parts(frame: Keyframe) {
  const match =
    /^translate\((-?[\d.]+)px, (-?[\d.]+)px\) rotate\((-?[\d.]+)deg\) scale\((-?[\d.]+), (-?[\d.]+)\)$/.exec(
      String(frame.transform),
    );
  if (!match) throw new Error(`not a jump transform: ${String(frame.transform)}`);
  const [left, top, angle, scaleX, scaleY] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
  ];
  // The translation moves the drawing's top left corner; it turns and scales about its middle.
  const y = top + SIZE.height / 2;
  const feet = y + (SIZE.height / 2) * scaleY;
  // Its lowest point, tilted: a bottom corner of the drawing.
  const radians = (Math.abs(angle) * Math.PI) / 180;
  const lowest =
    y +
    (SIZE.height / 2) * scaleY * Math.cos(radians) +
    (SIZE.width / 2) * scaleX * Math.sin(radians);
  return { x: left + SIZE.width / 2, y, angle, scaleX, scaleY, feet, lowest };
}

/** When the layer's clip switches, and from what to what. */
function cutSwitch(layer: Keyframe[]) {
  const index = layer.findIndex(
    (frame, at) => at > 0 && frame.offset === layer[at - 1]?.offset && frame.offset !== 0,
  );
  if (index < 0) throw new Error("the clip never switches");
  return {
    offset: layer[index]!.offset as number,
    before: String(layer[index - 1]!.clipPath),
    after: String(layer[index]!.clipPath),
  };
}

// The head over the sheet on a desktop, its edge at y = 140, and the seat on the dialog above it.
const HOME: Placement = { x: 793, y: 136, scale: 0.93 };
const SEAT: Placement = { x: 844, y: 104, scale: 0.87 };
const EDGE = 140;

describe("where the puppy looks", () => {
  it("looks straight ahead at a pointer right on its eyes", () => {
    expect(lookAt({ x: 100, y: 100 }, { x: 100.5, y: 100 })).toEqual({ x: 0, y: 0 });
  });

  it("turns fully toward a pointer far away, and partly toward one close by", () => {
    expect(lookAt({ x: 0, y: 0 }, { x: 900, y: 0 })).toEqual({ x: 1, y: 0 });
    expect(lookAt({ x: 0, y: 0 }, { x: 0, y: -900 })).toEqual({ x: 0, y: -1 });
    expect(lookAt({ x: 0, y: 0 }, { x: 80, y: 0 }, 160)).toEqual({ x: 0.5, y: 0 });
  });

  it("never looks further than 1 on either axis", () => {
    const look = lookAt({ x: 0, y: 0 }, { x: 600, y: 800 });
    expect(Math.hypot(look.x, look.y)).toBeCloseTo(1);
    expect(look.x).toBeCloseTo(0.6);
    expect(look.y).toBeCloseTo(0.8);
  });
});

describe("the puppy's jump", () => {
  it("draws the whole puppy over a box, as wide as it, from its top down", () => {
    const place = placeOver({ left: 700, top: 40, width: 112 }, SIZE);
    expect(place.scale).toBeCloseTo(112 / 120);
    expect(place.x).toBeCloseTo(756);
    expect(place.y).toBeCloseTo(40 + 66 * (112 / 120));
  });

  it("starts and ends exactly on the drawings it swaps with: upright, unsquashed", () => {
    const { puppy } = jumpKeyframes(HOME, SEAT, { size: SIZE, edge: EDGE, behind: "start" });
    expect(puppy).toHaveLength(31);
    expect(puppy[0]?.offset).toBe(0);
    expect(puppy.at(-1)?.offset).toBe(1);
    for (const [frame, place] of [
      [puppy[0]!, HOME],
      [puppy.at(-1)!, SEAT],
    ] as const) {
      const { x, y, angle, scaleX, scaleY } = parts(frame);
      expect(x).toBeCloseTo(place.x);
      expect(y).toBeCloseTo(place.y);
      expect(angle).toBeCloseTo(0);
      expect(scaleX).toBeCloseTo(place.scale);
      expect(scaleY).toBeCloseTo(place.scale);
    }
  });

  it("jumps up from behind the sheet, clear of its edge, before it comes down on the seat", () => {
    const { puppy } = jumpKeyframes(HOME, SEAT, { size: SIZE, edge: EDGE, behind: "start" });
    const top = Math.min(...puppy.map((frame) => parts(frame).y));
    expect(top).toBeLessThan(Math.min(HOME.y, SEAT.y) - 40);
    expect(Math.min(...puppy.map((frame) => parts(frame).feet))).toBeLessThan(EDGE);
  });

  it("is cut at the sheet's edge until it is clear of it, coming out", () => {
    const { puppy, layer } = jumpKeyframes(HOME, SEAT, {
      size: SIZE,
      edge: EDGE,
      behind: "start",
    });
    const cut = cutSwitch(layer);
    expect(cut.before).toBe("inset(0px 0px calc(100% - 140px) 0px)");
    expect(cut.after).toBe("none");
    expect(layer[0]?.clipPath).toBe(cut.before);
    expect(layer.at(-1)?.clipPath).toBe("none");
    for (const frame of puppy) {
      const { lowest } = parts(frame);
      // Once the cut is gone, nothing of it is left below the edge to show in front of the sheet.
      if ((frame.offset as number) < cut.offset) expect(lowest).toBeGreaterThan(EDGE);
      if (frame.offset === cut.offset) expect(lowest).toBeLessThanOrEqual(EDGE);
    }
  });

  it("is cut at the sheet's edge from the last moment it is clear of it, going home", () => {
    const { puppy, layer } = jumpKeyframes(SEAT, HOME, { size: SIZE, edge: EDGE, behind: "end" });
    const cut = cutSwitch(layer);
    expect(cut.before).toBe("none");
    expect(cut.after).toBe("inset(0px 0px calc(100% - 140px) 0px)");
    expect(layer.at(-1)?.clipPath).toBe(cut.after);
    for (const frame of puppy) {
      const { lowest } = parts(frame);
      // The cut comes while it is all above the edge, so that it cuts nothing in sight.
      if (frame.offset === cut.offset) expect(lowest).toBeLessThanOrEqual(EDGE);
      if ((frame.offset as number) > cut.offset) expect(lowest).toBeGreaterThan(EDGE);
    }
  });

  it("jumps high enough to clear an edge far above both ends", () => {
    // The page scrolled: the sheet's edge near the top of the window, the seat well below it.
    const home = { x: 300, y: 20, scale: 0.77 };
    const seat = { x: 320, y: 120, scale: 0.7 };
    const { puppy, layer } = jumpKeyframes(home, seat, { size: SIZE, edge: 24, behind: "start" });
    expect(Math.min(...puppy.map((frame) => parts(frame).feet))).toBeLessThanOrEqual(24);
    expect(cutSwitch(layer).after).toBe("none");
  });

  it("crouches before it springs and squashes as it lands, its feet staying put", () => {
    const { puppy } = jumpKeyframes(HOME, SEAT, { size: SIZE, edge: EDGE, behind: "start" });
    const crouched = parts(puppy[4]!);
    expect(crouched.scaleY).toBeLessThan(HOME.scale);
    expect(crouched.scaleX).toBeGreaterThan(HOME.scale);
    expect(crouched.feet).toBeCloseTo(HOME.y + 66 * HOME.scale, 1);
    const landed = parts(puppy[28]!);
    expect(landed.scaleY).toBeLessThan(SEAT.scale);
    expect(landed.feet).toBeCloseTo(SEAT.y + 66 * SEAT.scale, 1);
    // In the air, it is stretched.
    expect(parts(puppy[7]!).scaleY).toBeGreaterThan(parts(puppy[7]!).scaleX);
  });

  it("leans into the jump, forward as it leaves and back as it lands, and not at all straight up", () => {
    const right = jumpKeyframes(
      HOME,
      { ...SEAT, x: HOME.x + 200 },
      {
        size: SIZE,
        edge: EDGE,
        behind: "start",
      },
    ).puppy;
    expect(parts(right[7]!).angle).toBeGreaterThan(5);
    expect(parts(right[24]!).angle).toBeLessThan(-5);
    const left = jumpKeyframes(
      HOME,
      { ...SEAT, x: HOME.x - 200 },
      {
        size: SIZE,
        edge: EDGE,
        behind: "start",
      },
    ).puppy;
    expect(parts(left[7]!).angle).toBeLessThan(-5);
    const up = jumpKeyframes(
      HOME,
      { ...SEAT, x: HOME.x },
      {
        size: SIZE,
        edge: EDGE,
        behind: "start",
      },
    ).puppy;
    for (const frame of up) expect(parts(frame).angle).toBeCloseTo(0);
  });
});
