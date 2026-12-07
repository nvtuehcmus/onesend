import { formatSessionCode } from "@onesend/shared/protocol";
import type { ReactNode } from "react";

import { Sheet } from "../../components/ui";
import { useI18n } from "../../lib/i18n";

/** The sheet a device enters a session on: the session's code, then what entering takes. */
export function EntrySheet({ code, children }: { code: string; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <Sheet size="narrow">
      <p className="caps text-ink-3">{t("session.code")}</p>
      <h1
        aria-label={`${t("session.code")} ${formatSessionCode(code)}`}
        className="code mt-1 text-[clamp(2.1rem,9vw,2.9rem)] leading-none"
      >
        {formatSessionCode(code)}
      </h1>
      {children}
    </Sheet>
  );
}
