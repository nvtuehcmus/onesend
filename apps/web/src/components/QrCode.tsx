import { useMemo } from "react";
import { encode } from "uqr";

/**
 * A QR code drawn as one SVG path, on a stamp. Rendered here, in the browser:
 * the text it encodes (which may contain a link secret) goes to no service.
 * The stamp stays light and the code dark in every theme, so a camera can
 * always read it.
 */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { path, size } = useMemo(() => {
    const { data, size } = encode(text, { ecc: "M", border: 2 });
    let path = "";
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (data[y]?.[x]) path += `M${x} ${y}h1v1h-1z`;
      }
    }
    return { path, size };
  }, [text]);

  return (
    <div className="stamp size-[168px]">
      <svg
        role="img"
        aria-label={label}
        viewBox={`0 0 ${size} ${size}`}
        shapeRendering="crispEdges"
        className="size-full bg-(--stamp-paper)"
      >
        <path d={path} fill="var(--stamp-ink)" />
      </svg>
    </div>
  );
}
