import type { MessageKey } from "../../lib/i18n";
import { useI18n } from "../../lib/i18n";
import { useLiveStats } from "../../lib/live-stats";

/** A count as the page shows it, or a dash until the counter has spoken. */
function shown(value: number | undefined, locale: string): string {
  if (value === undefined) return "—";
  return new Intl.NumberFormat(locale).format(value);
}

/**
 * The visit counter, on the desk under every page, read like the counters on
 * a post office window: pages open now, browsers today, and browsers since
 * counting began (each browser once a day). See lib/live-stats.ts.
 */
export function LiveCount() {
  const { t, locale } = useI18n();
  const stats = useLiveStats();
  const counts: { label: MessageKey; hint: MessageKey; value: number | undefined }[] = [
    { label: "stats.online", hint: "stats.onlineHint", value: stats?.online },
    { label: "stats.today", hint: "stats.todayHint", value: stats?.today },
    { label: "stats.total", hint: "stats.totalHint", value: stats?.total },
  ];
  return (
    <p
      data-testid="live-count"
      className="caps flex basis-full flex-wrap items-baseline gap-x-6 gap-y-1.5"
    >
      {counts.map((count) => (
        <span key={count.label} title={t(count.hint)} className="whitespace-nowrap">
          {t(count.label)}{" "}
          <span className="ml-1 font-mono text-[0.86rem] font-semibold tracking-normal text-desk-ink tabular-nums">
            {shown(count.value, locale)}
          </span>
        </span>
      ))}
    </p>
  );
}
