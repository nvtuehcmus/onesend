import { cx } from "../../shared/components/ui";

const GLYPHS = {
  laptop: "M5 6h14v9H5zM2.5 18.5h19",
  phone: "M8 3h8v18H8zM11 17.5h2",
  tablet: "M4.5 3h15v18h-15zM11 17.5h2",
} as const;

function kindOf(label: string): keyof typeof GLYPHS {
  if (/iPhone|Android/.test(label)) return "phone";
  if (label.includes("iPad")) return "tablet";
  return "laptop";
}

const TONES = ["dev-red", "dev-blue", "dev-ink"] as const;

export function toneOf(id: string): string {
  return TONES[parseInt(id.slice(0, 2), 16) % TONES.length] ?? "dev-blue";
}

export function DeviceGlyph({ label, className }: { label: string; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="square"
      strokeLinejoin="miter"
      className={cx("size-9", className)}
    >
      <path d={GLYPHS[kindOf(label)]} />
    </svg>
  );
}

export function DeviceStamp({
  name,
  label,
  tone = "dev-blue",
  large = false,
}: {
  name: string;
  label: string;
  tone?: string;
  large?: boolean;
}) {
  return (
    <div className={cx("stamp dev", large && "dev-large")}>
      <div className={cx("stamp-face", tone)}>
        <DeviceGlyph label={label} />
        <span className="dev-name">{name}</span>
        <span className="dev-label">{label}</span>
      </div>
    </div>
  );
}
