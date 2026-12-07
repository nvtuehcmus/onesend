import type { ReactNode } from "react";

import { navigate } from "../lib/router";

/**
 * A link to another page of the app. It is a real link, which search engines
 * follow and a reader can open in a new tab; a plain click moves inside the
 * app, without reloading it.
 */
export function InternalLink({
  to,
  className,
  children,
  current,
}: {
  to: string;
  className?: string;
  children: ReactNode;
  /** Marks the link to the page being shown. */
  current?: boolean;
}) {
  let ariaCurrent: "page" | undefined;
  if (current) ariaCurrent = "page";
  return (
    <a
      href={to}
      aria-current={ariaCurrent}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (event.button !== 0) return;
        event.preventDefault();
        navigate(to);
      }}
      className={className}
    >
      {children}
    </a>
  );
}
