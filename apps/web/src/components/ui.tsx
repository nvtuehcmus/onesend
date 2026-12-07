import type { ButtonHTMLAttributes, ComponentProps, InputHTMLAttributes, ReactNode } from "react";
import { createContext, useContext, useEffect, useRef, useState } from "react";

/*
 * The parts every page is built from. Their look lives here and in
 * `styles.css` (see the note at its top); pages arrange them and add none of
 * their own colours.
 */

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "danger" | "danger-solid" | "ghost";

const VARIANTS: Record<Variant, string> = {
  primary: "bg-ink text-paper hover:bg-blue",
  secondary: "border-[1.5px] border-ink text-ink hover:bg-ink hover:text-paper",
  danger: "border-[1.5px] border-red text-red-ink hover:bg-red hover:text-paper",
  "danger-solid": "bg-red text-paper hover:bg-red-ink",
  ghost: "text-ink-2 hover:bg-well hover:text-ink",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: "sm" | "md";
}

export function Button({ variant = "primary", size = "md", className, ...props }: ButtonProps) {
  let sizeClass = "min-h-11 px-5 text-[0.82rem]";
  if (size === "sm") sizeClass = "min-h-8 px-2.5 text-[0.72rem]";
  return (
    <button
      type="button"
      {...props}
      className={cx(
        "inline-flex items-center justify-center gap-2 font-semibold tracking-[0.07em] whitespace-nowrap uppercase transition-colors [font-stretch:86%] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-45 disabled:active:translate-y-0",
        sizeClass,
        VARIANTS[variant],
        className,
      )}
    />
  );
}

const SHEET_SIZES = {
  /**
   * A working surface: as wide as the page allows, with a narrower margin,
   * and most of the window tall (`.sheet-work` in `styles.css`).
   */
  work: "sheet-work",
  wide: "max-w-[61rem]",
  text: "max-w-[46rem]",
  narrow: "max-w-[29rem]",
} as const;

const SHEET_MARGINS = {
  work: "px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-7",
  wide: "px-5 py-7 sm:p-9 lg:p-11",
  text: "px-5 py-7 sm:p-9 lg:p-11",
  narrow: "px-5 py-7 sm:p-9 lg:p-11",
} as const;

/**
 * What peeks over the top edge of every sheet: the support button
 * (features/sponsor/SupportPeek.tsx), which the app provides. A sheet with
 * something over its edge leaves room above it.
 */
export const SheetTop = createContext<ReactNode>(null);

/** The sheet of paper a page is written on. */
export function Sheet({
  size = "wide",
  className,
  children,
}: {
  size?: keyof typeof SHEET_SIZES;
  className?: string;
  children: ReactNode;
}) {
  const top = useContext(SheetTop);
  return (
    <div
      className={cx(
        "sheet relative mx-auto w-full",
        SHEET_SIZES[size],
        Boolean(top) && "sheet-peeked",
      )}
    >
      {top}
      <div className={cx(SHEET_MARGINS[size], className)}>{children}</div>
    </div>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="caps mb-1.5 block text-ink-2">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[0.8rem] leading-snug text-ink-3">{hint}</span>}
    </label>
  );
}

/** A ruled, lightly shaded space to write in, as on a form. 16px text keeps phones from zooming in. */
const INPUT =
  "w-full rounded-none border-0 border-b-[1.5px] border-ink bg-well px-3 py-2.5 text-base text-ink placeholder:text-ink-3";

export function TextInput({ className, ...props }: ComponentProps<"input">) {
  return <input {...props} className={cx(INPUT, className)} />;
}

export function TextArea({
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(INPUT, "min-h-24", className)} />;
}

export function Select({ className, ...props }: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(INPUT, className)} />;
}

export function Checkbox({
  label,
  hint,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3.5">
      <input type="checkbox" {...props} className="tick" />
      <span>
        <span className="block leading-snug font-medium">{label}</span>
        {hint && <span className="mt-1 block text-[0.8rem] leading-snug text-ink-3">{hint}</span>}
      </span>
    </label>
  );
}

/** A bar from 0 to 100. `moving` is work under way and `idle` work that waits; the other two are how it ended. */
export function Progress({
  value,
  state = "moving",
}: {
  value: number;
  state?: "moving" | "idle" | "done" | "failed";
}) {
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value)}
      className="progress"
    >
      <div
        className="progress-fill"
        data-state={state}
        style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
      />
    </div>
  );
}

export function Alert({
  tone = "danger",
  children,
}: {
  tone?: "danger" | "warning" | "info";
  children: ReactNode;
}) {
  const tones = {
    danger: "border-red bg-red/7 text-red-ink",
    warning: "border-manila-ink/45 bg-manila text-manila-ink",
    info: "border-ink/30 bg-well text-ink",
  };
  return (
    <div
      role="alert"
      className={cx("border-[1.5px] px-3.5 py-3 text-[0.9rem] leading-snug", tones[tone])}
    >
      {children}
    </div>
  );
}

/** A word pressed on with a rubber stamp. */
export function RubberStamp({ children }: { children: ReactNode }) {
  return <span className="rubber">{children}</span>;
}

/** A modal dialog on the platform's own `<dialog>`, which handles focus and Escape. */
export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide = false,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Room for a table. */
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  let width = "w-[min(33rem,calc(100vw-1.5rem))]";
  if (wide) width = "w-[min(40rem,calc(100vw-1.5rem))]";
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      className={cx("dialog m-auto max-h-[calc(100dvh-1.5rem)] overflow-y-auto p-0", width)}
    >
      {open && (
        <div className="px-5 py-6 sm:p-8">
          <h2 className="display text-[1.55rem]">{title}</h2>
          <div className="mt-4 space-y-3 text-[0.95rem] leading-relaxed text-ink-2">{children}</div>
          {footer && <div className="mt-7 flex flex-wrap justify-end gap-2.5">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

export function Spinner() {
  return (
    <span
      aria-hidden
      className="inline-block size-4 animate-spin rounded-full border-2 border-current border-r-transparent"
    />
  );
}

/** Copies text and confirms it for a moment. */
export function CopyButton({
  text,
  label,
  copiedLabel,
  className,
  disabled,
}: {
  text: string;
  label: string;
  copiedLabel: string;
  className?: string;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  let caption = label;
  if (copied) caption = copiedLabel;
  return (
    <Button
      variant="secondary"
      size="sm"
      className={className}
      disabled={disabled}
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => setCopied(true));
      }}
    >
      {copied && <Icon name="check" />}
      {caption}
    </Button>
  );
}

/*
 * Few icons, on purpose: a word is clearer than a picture nearly everywhere.
 * These are the ones that stand for an action whose button has no room for a
 * word, or that point a direction.
 */
const ICONS = {
  check: "m5 12.5 4.5 4.5L19 7",
  close: "M6 6l12 12M18 6 6 18",
  trash: "M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5",
  lock: "M7.5 11V8a4.5 4.5 0 0 1 9 0v3M5 11h14v9H5z",
  unlock: "M7.5 11V8a4.5 4.5 0 0 1 8.6-1.8M5 11h14v9H5z",
  warning: "M12 4 3 20h18zM12 10v5M12 17.5v.5",
  forward: "M4 12h15m-6-6 6 6-6 6",
  up: "M12 20V5m-6 6 6-6 6 6",
  down: "M12 4v15m-6-6 6 6 6-6",
} as const;

export function Icon({ name, className }: { name: keyof typeof ICONS; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="square"
      strokeLinejoin="miter"
      className={cx("size-4 shrink-0", className)}
    >
      <path d={ICONS[name]} />
    </svg>
  );
}
