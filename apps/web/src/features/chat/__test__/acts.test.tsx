import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { Act } from "../acts";
import { ACTS, keyframes, PARTS } from "../acts";
import { Dog } from "../Dog";

const acts: [string, Act][] = Object.entries(ACTS);

describe("the dog's tricks", () => {
  it.each(acts)("%s can be played: its moments come one after another", (_, { moves, turn }) => {
    for (const [part, times, track, [from, to] = [0, 1]] of moves) {
      const offsets = keyframes(track).map(({ offset }) => offset!);
      expect(offsets[0], part).toBe(0);
      expect(offsets.at(-1), part).toBe(1);
      expect(offsets, part).toEqual([...offsets].sort((a, b) => a - b));
      expect(times, part).toBeGreaterThan(0);
      expect(from, part).toBeGreaterThanOrEqual(0);
      expect(to, part).toBeGreaterThan(from);
      expect(to, part).toBeLessThanOrEqual(1);
    }
    expect(turn ?? 0.5).toBeGreaterThan(0);
    expect(turn ?? 0.5).toBeLessThan(1);
  });

  it("move parts that the dog has", () => {
    const drawing = renderToStaticMarkup(<Dog />);
    const classes = new Set(
      [...drawing.matchAll(/class="([^"]*)"/g)].flatMap(([, names]) => names!.split(" ")),
    );
    for (const [part, selector] of Object.entries(PARTS)) {
      // All of it runs across the page: that is the page's (ChatDog.tsx).
      if (part === "run") continue;
      for (const name of selector.split(" ")) expect(classes, part).toContain(name.slice(1));
    }
  });

  it("leave what comes and goes out of sight", () => {
    const frames = keyframes([
      [0.2, { show: 1 }],
      [0.8, { y: 5, show: 1 }],
    ]);
    expect(frames.map(({ opacity }) => opacity)).toEqual([0, 1, 1, 0]);
    expect(keyframes([[0.5, { y: 5 }]])[1]).not.toHaveProperty("opacity");
  });
});
