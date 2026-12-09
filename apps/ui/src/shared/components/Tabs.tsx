import type { KeyboardEvent, ReactNode } from "react";

import { cx } from "./ui";

export interface Tab<Id extends string> {
  id: Id;
  label: string;
}

function tabId(set: string, id: string): string {
  return `${set}-tab-${id}`;
}

function panelId(set: string, id: string): string {
  return `${set}-panel-${id}`;
}

export function Tabs<Id extends string>({
  set,
  label,
  tabs,
  value,
  small = false,
  onPick,
}: {
  set: string;
  label: string;
  tabs: readonly Tab<Id>[];
  value: Id;
  small?: boolean;
  onPick: (id: Id, pressed: boolean) => void;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.findIndex((tab) => tab.id === value);
    let to = at;
    if (event.key === "ArrowRight") to = (at + 1) % tabs.length;
    else if (event.key === "ArrowLeft") to = (at + tabs.length - 1) % tabs.length;
    else if (event.key === "Home") to = 0;
    else if (event.key === "End") to = tabs.length - 1;
    const next = tabs[to];
    if (to === at || !next) return;
    event.preventDefault();
    onPick(next.id, false);
    document.getElementById(tabId(set, next.id))?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cx("seg", small && "seg-small")}
    >
      {tabs.map((tab) => {
        const selected = tab.id === value;
        let tabIndex = -1;
        if (selected) tabIndex = 0;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={tabId(set, tab.id)}
            aria-selected={selected}
            aria-controls={panelId(set, tab.id)}
            tabIndex={tabIndex}
            onClick={(event) => onPick(tab.id, event.detail > 0)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function TabPanel({
  set,
  id,
  value,
  className,
  children,
}: {
  set: string;
  id: string;
  value: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      role="tabpanel"
      id={panelId(set, id)}
      aria-labelledby={tabId(set, id)}
      hidden={id !== value}
      className={className}
    >
      {children}
    </div>
  );
}
