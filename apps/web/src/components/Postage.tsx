import { useId, useMemo } from "react";

import { cx } from "./ui";

/*
 * What an envelope carries in its top right corner: a stamp, and the postmark
 * that cancels it. Here the stamp's face says what a session allows. Both are
 * pictures; a page that shows them also says the same thing in words.
 */

/** A smooth wave from `x` to the right, `segments` half-waves long. */
function wave(x: number, y: number, segments: number): string {
  return `M${x} ${y}q6-7 12 0${" t12 0".repeat(segments - 1)}`;
}

function Postmark({ lower, className }: { lower: string; className?: string }) {
  const id = useId();
  // A postmark carries the day it was struck.
  const date = useMemo(() => {
    const now = new Date();
    const two = (value: number) => String(value).padStart(2, "0");
    return `${two(now.getDate())}.${two(now.getMonth() + 1)}.${two(now.getFullYear() % 100)}`;
  }, []);

  return (
    <svg
      aria-hidden
      viewBox="0 0 232 104"
      fill="none"
      stroke="currentColor"
      className={cx("postmark", className)}
    >
      <defs>
        {/* Text sits outside the first arc and inside the second, so both read upright. */}
        <path id={`${id}-upper`} d="M19 52a33 33 0 0 1 66 0" />
        <path id={`${id}-lower`} d="M11.5 52a40.5 40.5 0 0 0 81 0" />
      </defs>
      <circle cx="52" cy="52" r="47" strokeWidth="2.2" />
      <circle cx="52" cy="52" r="28.5" strokeWidth="1.2" />
      <g fill="currentColor" stroke="none" className="postmark-text">
        <text fontSize="11" letterSpacing="2.4">
          <textPath href={`#${id}-upper`} startOffset="50%" textAnchor="middle">
            onesend
          </textPath>
        </text>
        <text fontSize="8.2" letterSpacing="0.7">
          <textPath href={`#${id}-lower`} startOffset="50%" textAnchor="middle">
            {lower}
          </textPath>
        </text>
        <text x="52" y="55.8" textAnchor="middle" fontSize="10.5" className="font-mono">
          {date}
        </text>
      </g>
      {[0, 1, 2, 3, 4].map((line) => (
        <path key={line} d={wave(104, 27 + line * 12.5, 10)} strokeWidth="2" />
      ))}
    </svg>
  );
}

export function PostageStamp({
  top,
  value,
  bottom,
  postmark,
  className,
}: {
  /** The small line above the figure. */
  top: string;
  /** The figure, as a stamp shows its price. */
  value: string;
  /** The small line under the figure. */
  bottom: string;
  /** The words around the lower half of the postmark. */
  postmark: string;
  className?: string;
}) {
  let valueSize = "text-[2.6rem]";
  if (value.length > 5) valueSize = "text-[1.9rem]";
  return (
    <div aria-hidden className={cx("relative h-[12.5rem] w-[15rem] select-none", className)}>
      <div className="stamp absolute top-0 right-1 h-[156px] w-[132px] rotate-[2.5deg]">
        <div className="stamp-face">
          <span className="caps text-[0.6rem]">{top}</span>
          <span className={cx("stamp-value", valueSize)}>{value}</span>
          <span className="caps text-[0.6rem]">{bottom}</span>
        </div>
      </div>
      {/* Struck low, so the wavy lines cancel the empty foot of the stamp and leave its figure readable. */}
      <Postmark
        lower={postmark}
        className="absolute top-[5.5rem] left-0 w-[14.25rem] -rotate-[8deg]"
      />
    </div>
  );
}
