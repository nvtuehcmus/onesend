import type { Ref, RefObject } from "react";
import { useCallback } from "react";

import { cx } from "../../components/ui";

/*
 * The puppy, drawn in SVG. Peeking over the top of every sheet it comes in
 * parts, because they sit at different depths: the head rises from behind
 * the sheet, the paws rest on the sheet's edge in front of it, and the tail
 * pokes up from behind it further along (see `.pup` in styles.css). Sitting
 * on the support dialog, and jumping there, it is whole.
 *
 * Every drawing of it shares one drawing space, 120 units wide, with the face
 * in the same place: peeking, the sheet's top edge is at y = 70. The colours
 * are the puppy's own (`--pup-*`) and stay the same in both themes, like a
 * stamp's.
 */

const INK = "var(--stamp-ink)";
const FUR = "var(--pup-fur)";
const EAR = "var(--pup-ear)";
const CREAM = "var(--pup-cream)";
const BLUSH = "var(--pup-blush)";
const TONGUE = "var(--pup-tongue)";
const GLINT = "var(--pup-glint)";
const SHINE = "var(--pup-shine)";

const OUTLINE = { stroke: INK, strokeWidth: 2.2, strokeLinejoin: "round" } as const;

/** A big dark eye with the shine that makes it sparkle, centred at (x, 44). */
function Eye({ x }: { x: number }) {
  return (
    <>
      <ellipse cx={x} cy={44} rx={5.8} ry={6.8} fill={INK} />
      {/* The light the eye holds in its lower half. */}
      <ellipse cx={x} cy={47.6} rx={3.5} ry={1.9} fill={GLINT} />
      <circle className="pup-shine" cx={x - 2} cy={41.4} r={2.5} fill={SHINE} />
      <circle cx={x + 2.1} cy={46} r={1.1} fill={SHINE} />
    </>
  );
}

/** A four-pointed twinkle in the air around the head. */
function Sparkle({ x, y, r, className }: { x: number; y: number; r: number; className?: string }) {
  const d = `M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z`;
  return <path className={cx("pup-spark", className)} d={d} fill={SHINE} />;
}

/** The face, shared by the head over the sheet and the puppy sitting on the dialog. */
function Face() {
  return (
    <g className="pup-tilt">
      {/* A tuft of hair, behind the top of the head. */}
      <path
        d="M54 19Q55.5 10.5 59.5 13.5Q61 8 64.5 12.5Q67 11.5 66.5 19Z"
        fill={FUR}
        {...OUTLINE}
      />
      <path
        d="M60 16C80 16 93 29 93 46C93 63 80 76 60 76C40 76 27 63 27 46C27 29 40 16 60 16Z"
        fill={FUR}
        {...OUTLINE}
      />
      {/* The pale blaze down the forehead, into the muzzle. */}
      <path d="M60 25C56.5 31 55.2 38.5 55.6 47H64.4C64.8 38.5 63.5 31 60 25Z" fill={CREAM} />
      <ellipse cx={60} cy={57.5} rx={14} ry={10.5} fill={CREAM} />
      <ellipse cx={41.5} cy={56} rx={4.6} ry={3} fill={BLUSH} opacity={0.85} />
      <ellipse cx={78.5} cy={56} rx={4.6} ry={3} fill={BLUSH} opacity={0.85} />
      <g className="pup-look">
        <g className="pup-blink">
          <Eye x={47.5} />
          <Eye x={72.5} />
        </g>
      </g>
      <g className="pup-tongue">
        <path
          d="M55.9 59C55.3 63.6 55.9 69.2 60 69.2C64.1 69.2 64.7 63.6 64.1 59Q61.8 60 60 58.2Q58.2 60 55.9 59Z"
          fill={TONGUE}
          stroke={INK}
          strokeWidth={1.4}
          strokeLinejoin="round"
        />
        <path
          d="M60 61V65.6"
          stroke={INK}
          strokeOpacity={0.35}
          strokeWidth={1}
          strokeLinecap="round"
        />
      </g>
      <path d="M54.6 50.2Q60 47.6 65.4 50.2Q65.2 54.4 60 56Q54.8 54.4 54.6 50.2Z" fill={INK} />
      <ellipse cx={58.3} cy={50.5} rx={1.7} ry={0.85} fill={SHINE} opacity={0.75} />
      <path
        d="M60 56V58M53.8 57.6Q56.9 61.6 60 58Q63.1 61.6 66.2 57.6"
        fill="none"
        stroke={INK}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Floppy ears, hanging over the sides of the head. */}
      <path
        className="pup-ear pup-ear-left"
        d="M44 21C36 17 25 21 21 32C17 43 18 55 23 61C27 66 34 62 36 55C38 47 37 37 40 30C41 27 42.5 24 44 21Z"
        fill={EAR}
        {...OUTLINE}
      />
      <path
        className="pup-ear pup-ear-right"
        d="M76 21C84 17 95 21 99 32C103 43 102 55 97 61C93 66 86 62 84 55C82 47 83 37 80 30C79 27 77.5 24 76 21Z"
        fill={EAR}
        {...OUTLINE}
      />
    </g>
  );
}

/** The head, which rises from behind the sheet: what is below y = 70 stays hidden behind it. */
export function PuppyHead({ ref }: { ref?: Ref<SVGSVGElement> }) {
  return (
    <svg ref={ref} aria-hidden viewBox="0 0 120 84" className="pup-head">
      <Face />
      <Sparkle x={13} y={15} r={4.2} />
      <Sparkle x={108} y={44} r={3} className="pup-spark-late" />
    </svg>
  );
}

/** A front paw resting on the sheet's edge, its toes over the front of it. */
function Paw({ x, className }: { x: number; className: string }) {
  const d =
    `M${x - 7.5} 70.5C${x - 7.5} 65.5 ${x - 4.4} 63.6 ${x} 63.6C${x + 4.4} 63.6 ${x + 7.5} 65.5 ${x + 7.5} 70.5` +
    `V75.4C${x + 7.5} 78.2 ${x + 4.8} 79.6 ${x} 79.6C${x - 4.8} 79.6 ${x - 7.5} 78.2 ${x - 7.5} 75.4Z`;
  return (
    <g className={className}>
      <path d={d} fill={CREAM} {...OUTLINE} />
      <path
        d={`M${x - 2.6} 75V78.8M${x + 2.6} 75V78.8`}
        stroke={INK}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
    </g>
  );
}

/** Both front paws, in front of the sheet, in the head's drawing space. */
export function PuppyPaws() {
  return (
    <svg aria-hidden viewBox="0 0 120 84" className="pup-paws">
      <Paw x={45} className="pup-paw pup-paw-left" />
      <Paw x={75} className="pup-paw pup-paw-right" />
    </svg>
  );
}

/** The tip of the tail, 40 units wide, the sheet's edge at y = 40. */
const TAIL =
  "M12 47C11 33 13 20 21 10C24 6.5 30.5 7 30 12.5C29.6 15 27.8 16.4 26.4 18.6C23.8 23.6 24 34 27 47Z";

export function PuppyTail() {
  return (
    <svg aria-hidden viewBox="0 0 40 46" className="pup-tail">
      <g className="pup-wag">
        <path d={TAIL} fill={FUR} />
        {/* A pale tip, like the blaze and the paws. */}
        <path
          d="M21.6 9.4C24.6 6.4 30.4 7.2 29.9 12.4C29.6 14.6 28.2 15.9 27 17.6C25.4 15.2 23.2 12.4 21.6 9.4Z"
          fill={CREAM}
        />
        <path d={TAIL} fill="none" {...OUTLINE} />
      </g>
    </svg>
  );
}

/** The sitting puppy's drawing space: as wide as the head's, with the body below the face. */
export const SITTING = { width: 120, height: 132 } as const;

/** The tail of the sitting puppy, from behind its right haunch. */
const SIT_TAIL =
  "M85 118.5C95.5 118 104.5 110.5 108.4 98.6C109.8 94 104.6 91.8 102.6 96C99.6 103.6 93.4 108.4 84 109.4Z";

/** A front paw on the ground, toes and all. */
function FrontPaw({ x }: { x: number }) {
  return (
    <>
      <ellipse cx={x} cy={122.6} rx={7.4} ry={4.8} fill={CREAM} {...OUTLINE} />
      <path
        d={`M${x - 2.4} 120.6V124.6M${x + 2.4} 120.6V124.6`}
        stroke={INK}
        strokeWidth={1.4}
        strokeLinecap="round"
      />
    </>
  );
}

/**
 * The whole puppy, sitting up and glad to see you: it bounces, pants with
 * its tongue out and wags its tail (`.pup-sit` in styles.css). It sits on the
 * support dialog and is the one that jumps there from the sheet.
 */
export function PuppySitting({
  ref,
  className,
}: {
  ref?: RefObject<SVGSVGElement | null>;
  className?: string;
}) {
  const drawn = useCallback(
    (svg: SVGSVGElement | null) => {
      if (ref) ref.current = svg;
      // Every drawing of it keeps the same time (`--sit-clock`, in styles.css), so that
      // the one jumping and the one in the seat can take each other's place unseen.
      svg?.style.setProperty("--sit-clock", `${-Math.round(performance.now())}ms`);
    },
    [ref],
  );
  return (
    <svg ref={drawn} aria-hidden viewBox="0 0 120 132" className={cx("pup-sit", className)}>
      <ellipse className="sit-shadow" cx={60} cy={128.4} rx={37} ry={3.2} />
      <g className="sit-bounce">
        <g className="sit-wag">
          <path d={SIT_TAIL} fill={FUR} />
          <path
            d="M104.2 93.2C107 92.4 110 94.8 108.4 98.6C107.8 100.2 107 101.6 106 102.8C105 100.4 103.8 98.2 102.6 96C103 94.6 103.4 93.6 104.2 93.2Z"
            fill={CREAM}
          />
          <path d={SIT_TAIL} fill="none" {...OUTLINE} />
        </g>
        {/* The body, its top hidden under the head. */}
        <path
          d="M41 62C34 77 30.6 95 31 111.6C31.4 121.6 38 126.6 60 126.6C82 126.6 88.6 121.6 89 111.6C89.4 95 86 77 79 62Z"
          fill={FUR}
          {...OUTLINE}
        />
        <path d="M48.6 70C46.6 82 49.4 94.6 60 99.6C70.6 94.6 73.4 82 71.4 70Z" fill={CREAM} />
        {/* The haunches, the hind paws peeping out in front of them. */}
        <path
          d="M34.4 98.6C25.4 101.6 21.8 115.6 27.2 123.2C31.2 128.4 41.2 128 44.6 122.8C47.2 116.8 44.2 103.8 34.4 98.6Z"
          fill={FUR}
          {...OUTLINE}
        />
        <path
          d="M85.6 98.6C94.6 101.6 98.2 115.6 92.8 123.2C88.8 128.4 78.8 128 75.4 122.8C72.8 116.8 75.8 103.8 85.6 98.6Z"
          fill={FUR}
          {...OUTLINE}
        />
        <ellipse cx={29} cy={125} rx={6.6} ry={3.6} fill={CREAM} {...OUTLINE} />
        <ellipse cx={91} cy={125} rx={6.6} ry={3.6} fill={CREAM} {...OUTLINE} />
        {/* The front legs, straight down from the chest. */}
        <path d="M46.6 88H58.4V121H46.6ZM61.6 88H73.4V121H61.6Z" fill={FUR} />
        <path
          d="M46.6 90V121M58.4 90V121M61.6 90V121M73.4 90V121"
          stroke={INK}
          strokeWidth={2.2}
          strokeLinecap="round"
        />
        <FrontPaw x={52.5} />
        <FrontPaw x={67.5} />
        <Face />
      </g>
    </svg>
  );
}

/** Where the eyes are in the support button's box, as a fraction of its height (Eye: 44 of 80 units). */
export const EYE_LEVEL = 0.55;
