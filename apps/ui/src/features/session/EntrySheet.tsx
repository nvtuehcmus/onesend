import { formatSessionCode } from "@onesend/server/protocol";
import type { ReactNode } from "react";

import { Sheet } from "../../shared/components/ui";
import { useI18n } from "../../shared/lib/i18n";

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
