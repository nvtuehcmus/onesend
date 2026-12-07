import type { ReactNode } from "react";

/** The sheet of paper that the pay page is: a small one, for a chat to show the whole of. */
export function PaySheet({
  title,
  footer,
  children,
}: {
  title: string;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section className="sheet px-3.5 pt-3 pb-3.5">
      <h1 aria-live="polite" className="display text-[1.2rem]">
        {title}
      </h1>
      <div className="mt-2.5 space-y-2.5 text-[0.92rem] leading-snug text-ink-2">{children}</div>
      {footer && <div className="mt-2.5 flex items-center justify-end gap-2.5">{footer}</div>}
    </section>
  );
}
