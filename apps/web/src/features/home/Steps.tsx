import type { MessageKey } from "../../lib/i18n";
import { useI18n } from "../../lib/i18n";

/** A phone gets the short words, so that the three boxes stay on one line. */
interface Step {
  long: MessageKey;
  short: MessageKey;
}

const CHOOSE: Step = { long: "steps.choose", short: "steps.chooseShort" };
const SEND: Step = { long: "steps.send", short: "steps.sendShort" };
const GIVE_CODE: Step = { long: "steps.code", short: "steps.codeShort" };
const GIVE_LINK: Step = { long: "steps.link", short: "steps.linkShort" };

/**
 * Where the person is in sending: three numbered boxes, the done ones ticked.
 * The third happens on the session's page. What is handed over there is the
 * code, or the link where the code alone opens nothing (`byLink`).
 */
export function Steps({ now, byLink }: { now: 1 | 2; byLink: boolean }) {
  const { t } = useI18n();
  const steps = [CHOOSE, SEND, GIVE_CODE];
  if (byLink) steps[2] = GIVE_LINK;
  return (
    <ol className="steps" aria-label={t("steps.label")}>
      {steps.map((step, index) => {
        const number = index + 1;
        let state = "later";
        if (number < now) state = "done";
        if (number === now) state = "now";
        let current: "step" | undefined;
        if (number === now) current = "step";
        return (
          <li key={step.long} className="contents">
            {index > 0 && <span aria-hidden className="step-rule" />}
            <span className="step" data-state={state} aria-current={current}>
              <span className="step-n">{number}</span>
              <span className="sm:hidden">{t(step.short)}</span>
              <span className="hidden sm:inline">{t(step.long)}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
