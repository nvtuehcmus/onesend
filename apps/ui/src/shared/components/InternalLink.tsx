import type { ReactNode } from "react";

import { navigate } from "../lib/router";

export function InternalLink({
  to,
  className,
  children,
  current,
}: {
  to: string;
  className?: string;
  children: ReactNode;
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
