/*
 * The dog's tricks, apart from the page so that they can be tested. The dog is
 * a jointed figure (Dog.tsx); a trick says, part by part, how that part has
 * been moved by which moment, and the browser's own animations play it. A part
 * a trick leaves alone keeps what it does at rest: the head bobs, the eyes
 * blink (chat.css). Every trick starts and ends at rest, so any can follow any
 * other.
 */

/** The parts a trick moves, and where each is found in the drawing. */
export const PARTS = {
  /** All of it, across the page: its moves are in pixels, the others' in the drawing's units. */
  run: ".dog-run",
  shadow: ".dog-shadow",
  /** The window with the dog in it, squashed about its foot; `spin` turns it about its middle. */
  ball: ".dog-ball",
  spin: ".dog-spin",
  tail: ".dog-tail",
  /** The dog, down behind the sill and up again. */
  duck: ".dog-duck",
  head: ".dog-head",
  leftEar: ".dog-ear-left",
  rightEar: ".dog-ear-right",
  tuft: ".dog-tuft",
  look: ".dog-look",
  brows: ".dog-brows",
  eyes: ".dog-eye",
  leftEye: ".dog-eye-left",
  glad: ".dog-glad",
  leftGlad: ".dog-glad-left",
  shut: ".dog-shut",
  dizzy: ".dog-dizzy",
  snout: ".dog-snout",
  mouth: ".dog-mouth",
  lap: ".dog-lap",
  letter: ".dog-letter",
  /** A front leg, and the paw at the end of it, which can turn over. */
  leftArm: ".dog-limb-left",
  rightArm: ".dog-limb-right",
  leftPaw: ".dog-hand-left",
  rightPaw: ".dog-hand-right",
  leftPads: ".dog-hand-left .dog-pads",
  rightPads: ".dog-hand-right .dog-pads",
  bark: ".dog-bark",
  wonder: ".dog-wonder",
  alarm: ".dog-alarm",
  stars: ".dog-stars",
  drops: ".dog-drops",
} as const;

export type Part = keyof typeof PARTS;

/** How a part has been moved from where it rests. */
export interface Move {
  /** Along, and down. A CSS length where all of it runs across the page. */
  x?: number | string;
  y?: number;
  /** Turned clockwise, in degrees. */
  turn?: number;
  /** How wide and how tall it is, as factors; a negative one mirrors it. */
  wide?: number;
  tall?: number;
  /** How solid, from 0 to 1, for what comes and goes. Unless told, it is not there. */
  show?: number;
  /** How it moves on from here: gathering speed, losing it, or neither. Both is the default. */
  ease?: "in" | "out" | "linear";
}

/** The moments of a move, from 0 to 1, and where the part has got to by each. */
export type Track = readonly (readonly [at: number, move: Move])[];

/** Which part moves, how many times over, how, and between which moments of the trick if not all along. */
export type Motion = readonly [
  part: Part,
  times: number,
  track: Track,
  during?: readonly [from: number, to: number],
];

export interface Act {
  ms: number;
  /** The moment of its turn, where it has one: what the dog says then is said then (talk.ts). */
  turn?: number;
  moves: readonly Motion[];
}

const EASINGS = {
  in: "cubic-bezier(0.5, 0, 0.9, 0.5)",
  out: "cubic-bezier(0.1, 0.5, 0.5, 1)",
  linear: "linear",
};

function transformOf({ x = 0, y = 0, turn = 0, wide = 1, tall = 1 }: Move): string {
  let along = `${x}`;
  if (typeof x === "number") along = `${x}px`;
  return `translate(${along}, ${y}px) rotate(${turn}deg) scale(${wide}, ${tall})`;
}

/** A track as the browser's animations take it, from rest to rest. */
export function keyframes(track: Track): Keyframe[] {
  const comesAndGoes = track.some(([, move]) => move.show !== undefined);
  const steps = [...track];
  if (steps[0]?.[0] !== 0) steps.unshift([0, {}]);
  if (steps.at(-1)?.[0] !== 1) steps.push([1, {}]);
  return steps.map(([offset, move]) => {
    let easing = "ease-in-out";
    if (move.ease) easing = EASINGS[move.ease];
    const frame: Keyframe = { offset, easing, transform: transformOf(move) };
    if (comesAndGoes) frame.opacity = move.show ?? 0;
    return frame;
  });
}

/** Has the dog under `root` do a trick; the animations it is made of. */
export function play(root: ParentNode, act: Act): Animation[] {
  return act.moves.flatMap(([part, times, track, [from, to] = [0, 1]]) =>
    [...root.querySelectorAll(PARTS[part])].map((element) =>
      element.animate(keyframes(track), {
        delay: act.ms * from,
        duration: (act.ms * (to - from)) / times,
        iterations: times,
      }),
    ),
  );
}

/** Kept somewhere from one moment to another, and at rest before and after; `slack` is how long it takes getting there. */
function keep(from: number, to: number, move: Move, slack = 0.06): Track {
  return [
    [from, {}],
    [from + slack, move],
    [to - slack, move],
    [to, {}],
  ];
}

/** From one place to another and back, over and over. */
function between(a: Move, b: Move): Track {
  return [
    [0.25, a],
    [0.75, b],
  ];
}

/** Other eyes than the open ones, from one moment to another. */
function eyes(kind: "glad" | "shut" | "dizzy", from: number, to: number): Motion[] {
  return [
    ["eyes", 1, keep(from, to, { tall: 0 }, 0.02)],
    [kind, 1, keep(from, to, { show: 1 }, 0.02)],
  ];
}

/** Ears thrown up and flopping back, as it goes up and comes down. */
function earsFly(times: number, far: number, during: readonly [number, number] = [0, 1]): Motion[] {
  return [
    [
      "leftEar",
      times,
      [
        [0.2, { turn: -8 }],
        [0.5, { turn: far }],
        [0.82, { turn: -10 }],
      ],
      during,
    ],
    [
      "rightEar",
      times,
      [
        [0.2, { turn: 8 }],
        [0.5, { turn: -far }],
        [0.82, { turn: 10 }],
      ],
      during,
    ],
  ];
}

/** Both ears up, from one moment to another. */
function earsUp(from: number, to: number, far: number, slack = 0.06): Motion[] {
  return [
    ["leftEar", 1, keep(from, to, { turn: far }, slack)],
    ["rightEar", 1, keep(from, to, { turn: -far }, slack)],
  ];
}

/** The tail, out from behind the window and beside itself. */
function wag(times: number): Motion[] {
  return [
    [
      "tail",
      times,
      [
        [0, { turn: -14, show: 1 }],
        [0.5, { turn: 18, show: 1 }],
        [1, { turn: -14, show: 1 }],
      ],
    ],
  ];
}

/** The right paw, up and waving, at either end of a wave. */
const WAVED = { out: { x: 120, y: -330, turn: 40 }, in: { x: 84, y: -340, turn: 12 } };

/** The same, done by the left one. */
function mirrored({ x, y, turn }: { x: number; y: number; turn: number }): Move {
  return { x: -x, y, turn: -turn };
}

/** Down out of sight behind the sill. */
const GONE: Move = { y: 830 };

export const ACTS = {
  /** The window rolls in, and out of it pops the dog. */
  arrive: {
    ms: 2100,
    turn: 0.8,
    moves: [
      [
        "run",
        1,
        [
          [0, { x: "calc(var(--dog) + 60px)" }],
          [0.42, {}],
        ],
      ],
      [
        "spin",
        1,
        [
          [0, { turn: 400 }],
          [0.42, {}],
        ],
      ],
      [
        "ball",
        1,
        [
          [0.42, {}],
          [0.5, { wide: 1.12, tall: 0.86, ease: "out" }],
          [0.6, { y: -90, wide: 0.95, tall: 1.06, ease: "in" }],
          [0.7, { wide: 1.08, tall: 0.9 }],
          [0.8, {}],
        ],
      ],
      [
        "duck",
        1,
        [
          [0, GONE],
          [0.48, GONE],
          [0.62, { y: -70 }],
          [0.72, { y: 24 }],
          [0.8, {}],
        ],
      ],
      [
        "leftPaw",
        1,
        [
          [0, { wide: 0, tall: 0 }],
          [0.54, { wide: 0, tall: 0 }],
          [0.62, { y: -40, wide: 1.25, tall: 1.25 }],
          [0.7, {}],
        ],
      ],
      [
        "rightPaw",
        1,
        [
          [0, { wide: 0, tall: 0 }],
          [0.57, { wide: 0, tall: 0 }],
          [0.65, { y: -40, wide: 1.25, tall: 1.25 }],
          [0.73, {}],
        ],
      ],
      [
        "leftArm",
        1,
        [
          [0, { y: 130 }],
          [0.54, { y: 130 }],
          [0.62, {}],
        ],
      ],
      [
        "rightArm",
        1,
        [
          [0, { y: 130 }],
          [0.57, { y: 130 }],
          [0.65, {}],
        ],
      ],
      [
        "leftEar",
        1,
        [
          [0.5, {}],
          [0.6, { turn: 100 }],
          [0.66, { turn: 100 }],
          [0.8, { turn: -16 }],
          [0.9, { turn: 8 }],
        ],
      ],
      [
        "rightEar",
        1,
        [
          [0.5, {}],
          [0.6, { turn: -100 }],
          [0.66, { turn: -100 }],
          [0.8, { turn: 16 }],
          [0.9, { turn: -8 }],
        ],
      ],
      ...eyes("glad", 0.58, 0.96),
    ],
  },

  /** It jumps for joy. */
  hop: {
    ms: 1650,
    moves: [
      [
        "ball",
        3,
        [
          [0.16, { wide: 1.09, tall: 0.86, ease: "out" }],
          [0.5, { y: -250, wide: 0.96, tall: 1.05, ease: "in" }],
          [0.84, { wide: 1.1, tall: 0.86 }],
        ],
      ],
      ["shadow", 3, [[0.5, { wide: 0.6 }]]],
      [
        "head",
        3,
        [
          [0.2, { y: 26 }],
          [0.5, { y: -40 }],
          [0.84, { y: 30 }],
        ],
      ],
      ["leftArm", 3, [[0.5, { y: -34 }]]],
      ["rightArm", 3, [[0.5, { y: -34 }]]],
      ...earsFly(3, 70),
      ...eyes("glad", 0.02, 0.98),
      ...wag(8),
    ],
  },

  /** Round and round after its tail, and then it sees stars. */
  spin: {
    ms: 2700,
    turn: 0.5,
    moves: [
      [
        "spin",
        1,
        [
          [0.04, { turn: 16 }],
          [0.5, { turn: -720 }],
          [0.58, { turn: -734 }],
          [0.66, { turn: -712 }],
          [0.74, { turn: -726 }],
          [0.84, { turn: -720 }],
          [1, { turn: -720 }],
        ],
      ],
      [
        "head",
        1,
        [
          [0.5, {}],
          [0.6, { turn: 12 }],
          [0.7, { turn: -12 }],
          [0.8, { turn: 8 }],
          [0.9, { turn: -6 }],
        ],
      ],
      ...earsFly(1, -50, [0.04, 0.56]),
      ...eyes("dizzy", 0.46, 0.96),
      [
        "stars",
        1,
        [
          [0.48, { show: 0 }],
          [0.54, { x: -30, show: 1 }],
          [0.64, { x: 40, turn: 5, show: 1 }],
          [0.74, { x: -40, turn: -5, show: 1 }],
          [0.84, { x: 30, show: 1 }],
          [0.94, { show: 0 }],
        ],
      ],
    ],
  },

  /** A paw up, waving. */
  wave: {
    ms: 2500,
    moves: [
      [
        "rightArm",
        1,
        [
          [0.06, { y: 30 }],
          [0.16, { x: 70, y: -300, turn: 20 }],
          [0.26, WAVED.out],
          [0.36, WAVED.in],
          [0.46, WAVED.out],
          [0.56, WAVED.in],
          [0.66, WAVED.out],
          [0.76, WAVED.in],
          [0.86, { x: 70, y: -280, turn: 24 }],
          [0.94, { y: 20 }],
        ],
      ],
      ["rightPaw", 1, keep(0.04, 0.96, { tall: -1 }, 0.1)],
      ["rightPads", 1, keep(0.1, 0.9, { show: 1 }, 0.02)],
      [
        "head",
        1,
        [
          [0.16, { turn: -9 }],
          [0.36, { turn: -3 }],
          [0.56, { turn: -9 }],
          [0.76, { turn: -3 }],
        ],
      ],
      [
        "leftEar",
        1,
        [
          [0.2, { turn: 20 }],
          [0.4, { turn: -4 }],
          [0.6, { turn: 20 }],
          [0.8, { turn: -4 }],
        ],
      ],
      ["brows", 1, keep(0.1, 0.9, { y: -16 })],
      ["mouth", 4, between({ tall: 1.25 }, { tall: 0.9 })],
      ...wag(9),
    ],
  },

  /** Both paws up: hooray! */
  cheer: {
    ms: 2200,
    moves: [
      [
        "leftArm",
        1,
        [
          [0.12, mirrored(WAVED.out)],
          [0.24, mirrored(WAVED.in)],
          [0.38, mirrored(WAVED.out)],
          [0.52, mirrored(WAVED.in)],
          [0.66, mirrored(WAVED.out)],
          [0.8, mirrored(WAVED.in)],
          [0.94, { y: 20 }],
        ],
      ],
      [
        "rightArm",
        1,
        [
          [0.12, WAVED.out],
          [0.24, WAVED.in],
          [0.38, WAVED.out],
          [0.52, WAVED.in],
          [0.66, WAVED.out],
          [0.8, WAVED.in],
          [0.94, { y: 20 }],
        ],
      ],
      ["leftPaw", 1, keep(0.02, 0.96, { tall: -1 }, 0.1)],
      ["rightPaw", 1, keep(0.02, 0.96, { tall: -1 }, 0.1)],
      ["leftPads", 1, keep(0.08, 0.9, { show: 1 }, 0.02)],
      ["rightPads", 1, keep(0.08, 0.9, { show: 1 }, 0.02)],
      [
        "ball",
        4,
        [
          [0.2, { wide: 1.05, tall: 0.93, ease: "out" }],
          [0.55, { y: -110, ease: "in" }],
          [0.85, { wide: 1.05, tall: 0.93 }],
        ],
      ],
      ["mouth", 4, between({ tall: 1.4, wide: 1.1 }, { tall: 1 })],
      ...earsFly(4, 46),
      ...eyes("glad", 0.06, 0.94),
      ...wag(9),
    ],
  },

  /** Down behind the sill, a peek over it, and boo! */
  peek: {
    ms: 3400,
    turn: 0.86,
    moves: [
      [
        "duck",
        1,
        [
          [0.08, { y: -30, ease: "in" }],
          [0.18, GONE],
          [0.34, GONE],
          [0.44, { y: 316 }],
          [0.62, { y: 316 }],
          [0.7, GONE],
          [0.78, GONE],
          [0.86, { y: -90 }],
          [0.93, { y: 20 }],
        ],
      ],
      [
        "look",
        1,
        [
          [0.44, {}],
          [0.48, { x: -26 }],
          [0.53, { x: -26 }],
          [0.56, { x: 24 }],
          [0.62, { x: 24 }],
          [0.68, {}],
        ],
      ],
      [
        "leftEar",
        1,
        [
          [0.06, {}],
          [0.13, { turn: 100 }],
          [0.19, {}],
          [0.36, {}],
          [0.44, { turn: 100 }],
          [0.64, { turn: 100 }],
          [0.7, {}],
          [0.8, {}],
          [0.86, { turn: 100 }],
          [0.94, { turn: -14 }],
        ],
      ],
      [
        "rightEar",
        1,
        [
          [0.06, {}],
          [0.13, { turn: -100 }],
          [0.19, {}],
          [0.36, {}],
          [0.44, { turn: -100 }],
          [0.64, { turn: -100 }],
          [0.7, {}],
          [0.8, {}],
          [0.86, { turn: -100 }],
          [0.94, { turn: 14 }],
        ],
      ],
      [
        "ball",
        1,
        [
          [0.76, {}],
          [0.8, { wide: 1.06, tall: 0.92, ease: "out" }],
          [0.87, { y: -70, ease: "in" }],
          [0.94, { wide: 1.05, tall: 0.94 }],
        ],
      ],
      ["mouth", 1, keep(0.8, 1, { tall: 1.5, wide: 1.15 })],
      ["brows", 1, keep(0.4, 0.66, { y: -20 })],
    ],
  },

  /** Down it goes, rummages about, and up it comes with a letter. */
  fetch: {
    ms: 3400,
    turn: 0.6,
    moves: [
      [
        "duck",
        1,
        [
          [0.06, { y: -30, ease: "in" }],
          [0.14, GONE],
          [0.48, GONE],
          [0.58, { y: -80 }],
          [0.66, { y: 16 }],
          [0.72, {}],
        ],
      ],
      ["ball", 8, between({ x: -16, turn: -2 }, { x: 16, turn: 2 }), [0.16, 0.46]],
      ["letter", 1, keep(0.46, 1, { show: 1 }, 0.01)],
      [
        "head",
        1,
        [
          [0.66, {}],
          [0.74, { turn: -8 }],
          [0.82, { turn: 6 }],
          [0.9, { turn: -6 }],
        ],
      ],
      [
        "leftEar",
        1,
        [
          [0.04, {}],
          [0.1, { turn: 100 }],
          [0.15, {}],
          [0.5, {}],
          [0.57, { turn: 100 }],
          [0.68, { turn: -14 }],
          [0.76, {}],
        ],
      ],
      [
        "rightEar",
        1,
        [
          [0.04, {}],
          [0.1, { turn: -100 }],
          [0.15, {}],
          [0.5, {}],
          [0.57, { turn: -100 }],
          [0.68, { turn: 14 }],
          [0.76, {}],
        ],
      ],
      ...eyes("glad", 0.66, 0.96),
      ...wag(12),
    ],
  },

  /** Woof, woof, woof. */
  bark: {
    ms: 1500,
    moves: [
      [
        "head",
        3,
        [
          [0.2, { turn: 3, y: 22 }],
          [0.4, { turn: -6, x: -18, y: -44 }],
          [0.7, { turn: -2, y: -10 }],
        ],
      ],
      [
        "mouth",
        3,
        [
          [0.26, {}],
          [0.36, { wide: 1.25, tall: 2 }],
          [0.66, { wide: 1.2, tall: 1.8 }],
          [0.8, {}],
        ],
      ],
      [
        "ball",
        3,
        [
          [0.22, { wide: 1.03, tall: 0.96 }],
          [0.42, { x: -10, y: -40, ease: "in" }],
          [0.64, {}],
        ],
      ],
      [
        "bark",
        3,
        [
          [0.32, { x: 60, wide: 0.5, show: 0 }],
          [0.42, { show: 1 }],
          [0.7, { x: -40, wide: 1.2, show: 1 }],
          [0.8, { x: -50, show: 0 }],
        ],
      ],
      ["brows", 3, [[0.4, { y: -18 }]]],
      ...earsFly(3, 34),
    ],
  },

  /** Nose to the glass, to lick it clean. */
  lick: {
    ms: 2900,
    moves: [
      [
        "head",
        1,
        [
          [0.14, { y: 40, wide: 1.2, tall: 1.2, turn: 4 }],
          [0.3, { y: 0, wide: 1.22, tall: 1.22, turn: -6 }],
          [0.4, { y: 40, wide: 1.2, tall: 1.2, turn: 4 }],
          [0.54, { y: 0, wide: 1.22, tall: 1.22, turn: -6 }],
          [0.64, { y: 40, wide: 1.2, tall: 1.2, turn: 4 }],
          [0.8, { y: 0, wide: 1.22, tall: 1.22, turn: -6 }],
        ],
      ],
      [
        "lap",
        3,
        [
          [0, { tall: -0.15, show: 1 }],
          [0.2, { tall: -0.55, show: 1, ease: "out" }],
          [0.62, { tall: 1, show: 1 }],
          [0.82, { tall: 1.05, wide: 0.92, show: 1 }],
          [1, { tall: -0.15, show: 1 }],
        ],
        [0.14, 0.86],
      ],
      ["ball", 1, keep(0, 1, { wide: 1.1, tall: 1.1 }, 0.14)],
      ...eyes("glad", 0.12, 0.88),
      ...wag(12),
    ],
  },

  /** A good shake, as after a bath. */
  shake: {
    ms: 1300,
    moves: [
      ["head", 8, between({ x: -14, turn: -11 }, { x: 14, turn: 11 })],
      ["leftEar", 8, between({ turn: 64 }, { turn: -20 })],
      ["rightEar", 8, between({ turn: 20 }, { turn: -64 })],
      ["tuft", 8, between({ turn: 26 }, { turn: -26 })],
      ["ball", 8, between({ x: -8 }, { x: 8 })],
      [
        "drops",
        2,
        [
          [0, { show: 0, wide: 0.6, tall: 0.6 }],
          [0.3, { show: 1 }],
          [1, { show: 0, wide: 1.3, tall: 1.3 }],
        ],
      ],
      ...eyes("shut", 0.02, 0.96),
    ],
  },

  /** Its head to one side, then the other: what's this? */
  tilt: {
    ms: 2300,
    moves: [
      [
        "head",
        1,
        [
          [0.12, { turn: -15, x: -20 }],
          [0.44, { turn: -15, x: -20 }],
          [0.56, { turn: 17, x: 20 }],
          [0.88, { turn: 17, x: 20 }],
        ],
      ],
      [
        "leftEar",
        1,
        [
          [0.12, { turn: 26 }],
          [0.44, { turn: 20 }],
          [0.56, { turn: -10 }],
          [0.88, { turn: -8 }],
        ],
      ],
      [
        "rightEar",
        1,
        [
          [0.12, { turn: 10 }],
          [0.44, { turn: 8 }],
          [0.56, { turn: -26 }],
          [0.88, { turn: -20 }],
        ],
      ],
      ["brows", 1, keep(0.06, 0.94, { y: -22 })],
      [
        "wonder",
        1,
        [
          [0.1, { show: 0, y: 60, wide: 0.4, tall: 0.4 }],
          [0.2, { show: 1, turn: -8 }],
          [0.5, { show: 1, turn: 8 }],
          [0.84, { show: 1, turn: -6 }],
          [0.94, { show: 0, y: -40 }],
        ],
      ],
    ],
  },

  /** Paws drumming on the sill: well? */
  drum: {
    ms: 2000,
    moves: [
      [
        "leftArm",
        6,
        [
          [0.05, {}],
          [0.25, { y: -70 }],
          [0.5, {}],
        ],
      ],
      [
        "rightArm",
        6,
        [
          [0.5, {}],
          [0.75, { y: -70 }],
          [0.98, {}],
        ],
      ],
      ["head", 6, between({ turn: -4, y: 10 }, { turn: 4, y: 10 })],
      ["brows", 1, keep(0.06, 0.94, { y: -20 })],
      ...earsFly(6, 14),
      ...wag(10),
    ],
  },

  /** Paws together, and the biggest eyes it can make: please. */
  beg: {
    ms: 2800,
    moves: [
      [
        "leftArm",
        1,
        [
          [0.1, { x: 92, y: -60 }],
          [0.2, { x: 92, y: -20 }],
          [0.3, { x: 92, y: -80 }],
          [0.4, { x: 92, y: -20 }],
          [0.5, { x: 92, y: -80 }],
          [0.6, { x: 92, y: -20 }],
          [0.7, { x: 92, y: -80 }],
          [0.82, { x: 92, y: -40 }],
          [0.92, {}],
        ],
      ],
      [
        "rightArm",
        1,
        [
          [0.1, { x: -100, y: -60 }],
          [0.2, { x: -100, y: -20 }],
          [0.3, { x: -100, y: -80 }],
          [0.4, { x: -100, y: -20 }],
          [0.5, { x: -100, y: -80 }],
          [0.6, { x: -100, y: -20 }],
          [0.7, { x: -100, y: -80 }],
          [0.82, { x: -100, y: -40 }],
          [0.92, {}],
        ],
      ],
      [
        "head",
        1,
        [
          [0.14, { y: -50, turn: 5 }],
          [0.4, { y: -50, turn: -3 }],
          [0.66, { y: -50, turn: 5 }],
          [0.86, { y: -50 }],
        ],
      ],
      ["eyes", 1, keep(0.06, 0.94, { wide: 1.16, tall: 1.18 })],
      ["brows", 1, keep(0.06, 0.94, { y: -34 })],
      ["mouth", 1, keep(0.06, 0.94, { wide: 0.7, tall: 0.5 })],
      ...earsUp(0.06, 0.94, -12),
    ],
  },

  /** Paws over its eyes, and a look out between them. */
  shy: {
    ms: 2800,
    moves: [
      [
        "leftArm",
        1,
        [
          [0.14, { x: -24, y: -300, turn: 15 }],
          [0.46, { x: -24, y: -300, turn: 15 }],
          [0.54, { x: -80, y: -210, turn: 4 }],
          [0.68, { x: -80, y: -210, turn: 4 }],
          [0.76, { x: -24, y: -300, turn: 15 }],
          [0.86, { x: -24, y: -300, turn: 15 }],
        ],
      ],
      ["rightArm", 1, keep(0.02, 1, { x: 44, y: -350, turn: -14 }, 0.12)],
      ["leftPaw", 1, keep(0.04, 0.98, { tall: -1 }, 0.1)],
      ["rightPaw", 1, keep(0.04, 0.98, { tall: -1 }, 0.1)],
      [
        "head",
        1,
        [
          [0.14, { y: 30, turn: -6 }],
          [0.46, { y: 30, turn: 4 }],
          [0.6, { y: 30, turn: -8 }],
          [0.86, { y: 30, turn: -4 }],
        ],
      ],
      ...earsUp(0.06, 0.94, -10),
    ],
  },

  /** Off along the edge of the page like a dropped ball, and back. */
  zoom: {
    ms: 3400,
    moves: [
      [
        "run",
        1,
        [
          [0.06, { x: "10px", ease: "in" }],
          [0.46, { x: "calc(var(--dog-run) * -1)" }],
          [0.56, { x: "calc(var(--dog-run) * -1)", ease: "in" }],
          [0.94, {}],
        ],
      ],
      [
        "spin",
        1,
        [
          [0.06, { turn: 10, ease: "in" }],
          [0.46, { turn: -720 }],
          [0.56, { turn: -720, ease: "in" }],
          [0.94, { turn: 12 }],
        ],
      ],
      ...earsFly(2, -44),
      [
        "stars",
        1,
        [
          [0.92, { show: 0 }],
          [0.95, { show: 1 }],
          [1, { show: 0 }],
        ],
      ],
    ],
  },

  /** To the left, to the right. */
  dance: {
    ms: 2800,
    moves: [
      [
        "ball",
        4,
        [
          [0, { x: -40, turn: -7, wide: 1.03, tall: 0.97 }],
          [0.25, { y: -40 }],
          [0.5, { x: 40, turn: 7, wide: 1.03, tall: 0.97 }],
          [0.75, { y: -40 }],
          [1, { x: -40, turn: -7, wide: 1.03, tall: 0.97 }],
        ],
        [0.06, 0.94],
      ],
      [
        "head",
        4,
        [
          [0, { turn: 9 }],
          [0.5, { turn: -9 }],
          [1, { turn: 9 }],
        ],
        [0.06, 0.94],
      ],
      [
        "leftArm",
        4,
        [
          [0, { y: -110 }],
          [0.5, {}],
          [1, { y: -110 }],
        ],
        [0.06, 0.94],
      ],
      [
        "rightArm",
        4,
        [
          [0, {}],
          [0.5, { y: -110 }],
          [1, {}],
        ],
        [0.06, 0.94],
      ],
      [
        "leftEar",
        4,
        [
          [0, { turn: 34 }],
          [0.5, { turn: -8 }],
          [1, { turn: 34 }],
        ],
        [0.06, 0.94],
      ],
      [
        "rightEar",
        4,
        [
          [0, { turn: 8 }],
          [0.5, { turn: -34 }],
          [1, { turn: 8 }],
        ],
        [0.06, 0.94],
      ],
      ...eyes("glad", 0.08, 0.92),
      ...wag(12),
    ],
  },

  /** Ah… ah… choo! */
  sneeze: {
    ms: 2300,
    turn: 0.52,
    moves: [
      [
        "head",
        1,
        [
          [0.16, { y: -26, turn: 7 }],
          [0.28, { y: -14, turn: 4 }],
          [0.46, { y: -50, turn: 11, ease: "in" }],
          [0.54, { x: -20, y: 70, turn: -10 }],
          [0.64, { y: -10 }],
        ],
      ],
      [
        "mouth",
        1,
        [
          [0.16, { tall: 0.5 }],
          [0.46, { wide: 0.7, tall: 1.3 }],
          [0.54, { wide: 1.2, tall: 1.9 }],
          [0.66, {}],
        ],
      ],
      [
        "ball",
        1,
        [
          [0.48, {}],
          [0.55, { x: 70, turn: 9 }],
          [0.68, { x: -12, turn: -2 }],
          [0.78, {}],
        ],
      ],
      [
        "drops",
        1,
        [
          [0.5, { show: 0, wide: 0.5, tall: 0.5 }],
          [0.58, { show: 1 }],
          [0.78, { show: 0, wide: 1.3, tall: 1.3 }],
        ],
      ],
      [
        "leftEar",
        1,
        [
          [0.46, { turn: -14 }],
          [0.56, { turn: 80 }],
          [0.72, { turn: -10 }],
        ],
      ],
      [
        "rightEar",
        1,
        [
          [0.46, { turn: 14 }],
          [0.56, { turn: -80 }],
          [0.72, { turn: 10 }],
        ],
      ],
      ...eyes("shut", 0.14, 0.66),
    ],
  },

  /** Nose going, all over the air: what have you brought? */
  sniff: {
    ms: 2200,
    moves: [
      ["snout", 12, between({ y: -9 }, { y: 5 })],
      [
        "head",
        1,
        [
          [0.14, { x: -34, y: -10, turn: -7 }],
          [0.4, { x: -40, y: -26, turn: -9 }],
          [0.6, { x: 30, y: -10, turn: 7 }],
          [0.84, { x: 30, y: -26, turn: 8 }],
        ],
      ],
      ["mouth", 1, keep(0.02, 0.98, { tall: 0.12 })],
      ["brows", 12, between({ y: -8 }, {})],
    ],
  },

  /** A long yawn. */
  yawn: {
    ms: 2800,
    moves: [
      [
        "head",
        1,
        [
          [0.2, { y: -34, turn: 6 }],
          [0.6, { y: -44, turn: 9 }],
          [0.8, { y: 40, turn: -5 }],
        ],
      ],
      [
        "mouth",
        1,
        [
          [0.1, {}],
          [0.26, { wide: 1.1, tall: 2 }],
          [0.58, { wide: 1.2, tall: 2.3 }],
          [0.74, { tall: 0.2 }],
          [0.9, { tall: 0.2 }],
        ],
      ],
      ["brows", 1, keep(0.1, 0.7, { y: -22 })],
      ...eyes("shut", 0.14, 0.94),
      ...earsUp(0.1, 0.7, -14),
    ],
  },

  /** Woken with a start. */
  start: {
    ms: 1000,
    moves: [
      [
        "ball",
        1,
        [
          [0.12, { wide: 1.12, tall: 0.82, ease: "out" }],
          [0.42, { y: -280, wide: 0.94, tall: 1.08, ease: "in" }],
          [0.76, { wide: 1.1, tall: 0.86 }],
        ],
      ],
      ["shadow", 1, [[0.42, { wide: 0.6 }]]],
      ["duck", 1, [[0.42, { y: -90 }]]],
      [
        "leftEar",
        1,
        [
          [0.42, { turn: 110 }],
          [0.82, { turn: -12 }],
        ],
      ],
      [
        "rightEar",
        1,
        [
          [0.42, { turn: -110 }],
          [0.82, { turn: 12 }],
        ],
      ],
      ["tuft", 1, [[0.42, { tall: 1.8 }]]],
      ["eyes", 1, keep(0.06, 0.94, { wide: 1.2, tall: 1.24 }, 0.1)],
      ["brows", 1, keep(0.06, 0.94, { y: -40 }, 0.1)],
      ["mouth", 1, keep(0.06, 0.94, { wide: 1.1, tall: 1.7 }, 0.1)],
      ["leftArm", 1, [[0.42, { y: -150, turn: -20 }]]],
      ["rightArm", 1, [[0.42, { y: -150, turn: 20 }]]],
      [
        "alarm",
        1,
        [
          [0.08, { show: 0, y: 80, wide: 0.4, tall: 0.4 }],
          [0.2, { show: 1 }],
          [0.8, { show: 1 }],
          [0.96, { show: 0 }],
        ],
      ],
    ],
  },

  /** A wink. */
  wink: {
    ms: 1300,
    moves: [
      ["leftEye", 1, keep(0.2, 0.76, { tall: 0 }, 0.04)],
      ["leftGlad", 1, keep(0.2, 0.76, { show: 1 }, 0.04)],
      ["head", 1, keep(0.06, 0.94, { turn: -12 }, 0.16)],
      ["mouth", 1, keep(0.06, 0.94, { wide: 1.15, tall: 1.3 }, 0.16)],
      ["brows", 1, keep(0.06, 0.94, { y: -14 }, 0.16)],
      ["rightEar", 1, keep(0.06, 0.94, { turn: -30 }, 0.16)],
    ],
  },
} as const satisfies Record<string, Act>;

export type ActName = keyof typeof ACTS;
