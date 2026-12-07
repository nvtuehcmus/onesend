import type { PassView } from "@onesend/shared/contract";
import { useState } from "react";

import { cx } from "../../components/ui";
import { track } from "../../lib/analytics";
import { useConfig } from "../../lib/config";
import { formatTimeLeft } from "../../lib/format";
import { durationUnits, useI18n } from "../../lib/i18n";
import { usePass } from "../../lib/pass";
import { useNow } from "../session/use-session";
import type { SellingConfig } from "./parts";
import { UpgradeDialog } from "./UpgradeDialog";

/**
 * The plan button in the header: a red label to buy the paid plan, a blue one
 * with the time left once this device holds a key. It opens the plan dialog.
 */
export function UpgradeButton() {
  const { t } = useI18n();
  const config = useConfig();
  const pass = usePass();
  const now = useNow(60_000);
  const [open, setOpen] = useState(false);
  if (!config?.upgrade) return null;

  let view: PassView | null = null;
  if (pass.status === "ready") view = pass.view;
  const active = view?.state === "active";
  let label: string;
  if (!view) {
    label = t("upgrade.button");
  } else if (active) {
    label = t("upgrade.active", { left: formatTimeLeft(view.expiresAt - now, durationUnits(t)) });
  } else {
    label = t("upgrade.expired");
  }
  // A phone's header has room for the plan's name only.
  let short = label;
  if (view) short = t("upgrade.col.plus");
  let tone = "sticker-red";
  if (active) tone = "sticker-blue";

  return (
    <>
      <button
        type="button"
        data-testid="upgrade-button"
        onClick={() => {
          track("upgrade_open");
          setOpen(true);
        }}
        className={cx("sticker", tone)}
      >
        <span className="sm:hidden">{short}</span>
        <span className="hidden sm:inline">{label}</span>
      </button>
      {open && <UpgradeDialog config={config as SellingConfig} onClose={() => setOpen(false)} />}
    </>
  );
}
