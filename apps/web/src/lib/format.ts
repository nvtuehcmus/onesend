const UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** A size for people: binary multiples, at most one decimal. */
export function formatBytes(bytes: number, locale: string): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  let digits = 1;
  if (unit === 0 || value >= 100) digits = 0;
  return `${value.toLocaleString(locale, { maximumFractionDigits: digits })} ${UNITS[unit]}`;
}

export function formatRate(bytesPerSecond: number, locale: string): string {
  return `${formatBytes(bytesPerSecond, locale)}/s`;
}

export interface DurationUnits {
  day: string;
  hour: string;
  minute: string;
  second: string;
}

/** The largest two units of a duration, leaving out a second unit that is zero: "23 h 59 min", "1 d". */
export function formatDuration(milliseconds: number, units: DurationUnits): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const parts: [number, string][] = [
    [Math.floor(seconds / 86_400), units.day],
    [Math.floor((seconds % 86_400) / 3600), units.hour],
    [Math.floor((seconds % 3600) / 60), units.minute],
    [seconds % 60, units.second],
  ];
  const first = parts.findIndex(([value]) => value > 0);
  if (first < 0) return `0 ${units.second}`;
  return parts
    .slice(first, first + 2)
    .filter(([value], index) => index === 0 || value > 0)
    .map(([value, unit]) => `${value} ${unit}`)
    .join(" ");
}

/** An amount of Vietnamese dong: "50.000 ₫" in Vietnamese, "₫50,000" in English. */
export function formatVnd(amount: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "VND",
    maximumFractionDigits: 0,
  }).format(amount);
}

/** A day, the way people of the locale write it. */
export function formatDate(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(at);
}

/** A day and time, the way people of the locale write it. */
export function formatDateTime(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(at);
}

/** Time left in its largest unit only, rounded: "7 d", "5 h", "12 min". For tight places. */
export function formatTimeLeft(milliseconds: number, units: DurationUnits): string {
  const ms = Math.max(0, milliseconds);
  if (ms >= 86_400_000) return `${Math.round(ms / 86_400_000)} ${units.day}`;
  if (ms >= 3_600_000) return `${Math.round(ms / 3_600_000)} ${units.hour}`;
  return `${Math.max(1, Math.round(ms / 60_000))} ${units.minute}`;
}

export function percent(done: number, total: number): number {
  if (total <= 0) {
    if (done > 0) return 100;
    return 0;
  }
  return Math.min(100, Math.max(0, (done / total) * 100));
}
