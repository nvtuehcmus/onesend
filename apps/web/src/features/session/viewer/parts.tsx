import type { ReactNode } from "react";

import { Spinner } from "../../../components/ui";
import { useI18n } from "../../../lib/i18n";

/** While a file is fetched and opened. */
export function Opening({ percent }: { percent: number | null }) {
  const { t } = useI18n();
  let text = t("viewer.opening");
  if (percent !== null && percent > 0) text = `${text} ${percent}%`;
  return (
    <p role="status" className="m-auto flex items-center gap-3 text-[0.9rem]">
      <Spinner /> {text}
    </p>
  );
}

/** What is said in place of a file that cannot be shown, on a slip of paper. */
export function Slip({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div role="alert" className="viewer-slip">
      <p>{children}</p>
      {actions && <div className="mt-5 flex flex-wrap gap-2.5">{actions}</div>}
    </div>
  );
}
