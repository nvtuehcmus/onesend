import type { ComponentType } from "react";
import { lazy } from "react";

import { useI18n } from "../lib/i18n";
import { Alert, Button, Sheet } from "./ui";

function Missing() {
  const { t } = useI18n();
  return (
    <Sheet size="narrow">
      <Alert>{t("error.network")}</Alert>
      <Button variant="secondary" className="mt-5" onClick={() => window.location.reload()}>
        {t("common.retry")}
      </Button>
    </Sheet>
  );
}

export function later<Props>(load: () => Promise<ComponentType<Props>>) {
  return lazy<ComponentType<Props>>(() =>
    load().then(
      (part) => ({ default: part }),
      () => ({ default: Missing }),
    ),
  );
}
