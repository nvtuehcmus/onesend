import type { ConfigResponse, PassDevice, UpgradeInfo } from "@onesend/shared/contract";
import { plusPrice } from "@onesend/shared/contract";

import { Button, Spinner } from "../../components/ui";
import {
  formatBytes,
  formatDate,
  formatDateTime,
  formatDuration,
  formatVnd,
} from "../../lib/format";
import type { Translate } from "../../lib/i18n";
import { durationUnits, useI18n } from "../../lib/i18n";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A configuration that sells a plan. */
export type SellingConfig = ConfigResponse & { upgrade: UpgradeInfo };

/** What a buyer chooses: whole days, and space in sealed bytes. */
export interface PlusChoice {
  days: number;
  storageBytes: number;
}

/** What the dialog opens with: a week (within what is sold), and the least space. */
export function firstChoice(upgrade: UpgradeInfo): PlusChoice {
  const days = Math.min(Math.max(7, upgrade.days.min), upgrade.days.max);
  return { days, storageBytes: upgrade.storageSteps[0] ?? 0 };
}

export function dayText(t: Translate, days: number): string {
  if (days === 1) return t("upgrade.day");
  return t("upgrade.days", { days });
}

/**
 * What the free plan and the paid plan give, side by side, like the table of
 * rates a post office pins up. Every number is the one the server enforces;
 * the paid plan's space is the one being chosen. The last row says how many
 * of the buyer's devices one key works on.
 */
export function Benefits({ config, choice }: { config: SellingConfig; choice: PlusChoice }) {
  const { t, locale } = useI18n();
  const free = config.limits;
  const { upgrade } = config;
  const size = (value: number) => formatBytes(value, locale);

  const rows: [string, string, string][] = [
    [
      t("upgrade.row.storage"),
      t("upgrade.row.storageFree", { size: size(free.maxSessionBytes) }),
      t("upgrade.row.storagePlus", { size: size(choice.storageBytes) }),
    ],
    [
      t("upgrade.row.lifetime"),
      t("upgrade.row.lifetimeFree", {
        time: formatDuration(config.ttlSeconds * 1000, durationUnits(t)),
      }),
      t("upgrade.row.lifetimePlus"),
    ],
    [
      t("upgrade.row.daily"),
      t("upgrade.row.dailyFree", { network: size(config.freeDaily.networkBytes) }),
      t("upgrade.row.dailyPlus"),
    ],
    [t("upgrade.row.keyDevices"), "—", upgrade.passDevices.toLocaleString(locale)],
  ];

  return (
    <table data-testid="benefits" className="w-full border-collapse text-[0.86rem] leading-snug">
      <thead>
        <tr className="border-b-2 border-ink">
          <td />
          <th scope="col" className="caps px-2 pb-1.5 text-left text-ink-3">
            {t("upgrade.col.free")}
          </th>
          <th scope="col" className="caps pb-1.5 pl-2 text-left text-blue">
            {t("upgrade.col.plus")}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, freeValue, plusValue]) => (
          <tr key={label} className="border-b border-rule align-baseline">
            <th scope="row" className="py-2 pr-2 text-left font-normal text-ink-2">
              {label}
            </th>
            <td className="px-2 py-2 text-ink-3">{freeValue}</td>
            <td className="py-2 pl-2 font-semibold text-ink">{plusValue}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The two dials a buyer sets: how long the key keeps files, and how much its
 * sessions may send. The price follows as they move; the server prices the
 * order again from the same numbers, and its amount is the one paid.
 */
export function PlusChooser({
  upgrade,
  choice,
  now,
  brief = false,
  onChange,
}: {
  upgrade: UpgradeInfo;
  choice: PlusChoice;
  now: number;
  /** The dials alone, without a word about them. */
  brief?: boolean;
  onChange: (choice: PlusChoice) => void;
}) {
  const { t, locale } = useI18n();
  const steps = upgrade.storageSteps;
  const size = (value: number) => formatBytes(value, locale);
  const price = plusPrice(upgrade.price, choice.days, choice.storageBytes);
  return (
    <div className="space-y-5">
      <Dial
        id="plus-days"
        label={t("upgrade.time")}
        value={dayText(t, choice.days)}
        ends={[dayText(t, upgrade.days.min), dayText(t, upgrade.days.max)]}
        hint={
          !brief && t("upgrade.timeHint", { date: formatDate(now + choice.days * DAY_MS, locale) })
        }
        min={upgrade.days.min}
        max={upgrade.days.max}
        position={choice.days}
        onMove={(days) => onChange({ ...choice, days })}
      />
      <Dial
        id="plus-space"
        label={t("upgrade.space")}
        value={size(choice.storageBytes)}
        ends={[size(steps[0] ?? 0), size(steps.at(-1) ?? 0)]}
        hint={!brief && t("upgrade.spaceHint")}
        min={0}
        max={steps.length - 1}
        position={Math.max(0, steps.indexOf(choice.storageBytes))}
        onMove={(index) =>
          onChange({ ...choice, storageBytes: steps[index] ?? choice.storageBytes })
        }
      />
      {!brief && (
        <p className="flex items-baseline justify-between gap-4 border-t-2 border-ink pt-3">
          <span className="caps text-ink-2">{t("upgrade.price")}</span>
          <span data-testid="plus-price" className="font-mono text-[1.3rem] font-semibold text-ink">
            {formatVnd(price, locale)}
          </span>
        </p>
      )}
    </div>
  );
}

/** One dial: a slider over whole steps, what it is set to, and its two ends. */
function Dial({
  id,
  label,
  value,
  ends,
  hint,
  min,
  max,
  position,
  onMove,
}: {
  id: string;
  label: string;
  /** The setting, as it is read out: "7 days", "500 GB". */
  value: string;
  ends: [string, string];
  hint: string | false;
  min: number;
  max: number;
  position: number;
  onMove: (position: number) => void;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="caps text-ink-2">
          {label}
        </label>
        <output htmlFor={id} className="font-mono text-[1rem] font-semibold text-ink">
          {value}
        </output>
      </div>
      <input
        id={id}
        name={id}
        type="range"
        min={min}
        max={max}
        step={1}
        value={position}
        aria-valuetext={value}
        onChange={(event) => onMove(Number(event.target.value))}
        className="dial mt-1.5"
      />
      <div aria-hidden className="flex justify-between font-mono text-[0.72rem] text-ink-3">
        <span>{ends[0]}</span>
        <span>{ends[1]}</span>
      </div>
      {hint && <p className="mt-1.5 text-[0.8rem] leading-snug text-ink-3">{hint}</p>}
    </div>
  );
}

/** The devices a key is active on, with a way to sign each out. */
export function DeviceList({
  devices,
  busy,
  onSignOut,
}: {
  devices: readonly PassDevice[];
  /** The device being signed out right now, if any. */
  busy: string | null;
  /** Absent where devices are only shown. The current device is never offered. */
  onSignOut?: (deviceId: string) => void;
}) {
  const { t, locale } = useI18n();
  return (
    <ul data-testid="pass-devices" className="border-t border-rule">
      {devices.map((device) => (
        <li key={device.id} className="flex items-center gap-3 border-b border-rule py-2.5">
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-ink">
              {device.label}
              {device.current && (
                <span className="caps ml-2 text-blue">{t("pass.thisDevice")}</span>
              )}
            </p>
            <p className="font-mono text-[0.74rem] text-ink-3">
              {t("pass.lastSeen", { time: formatDateTime(device.lastSeenAt, locale) })}
            </p>
          </div>
          {onSignOut && !device.current && (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy !== null}
              onClick={() => onSignOut(device.id)}
            >
              {busy === device.id && <Spinner />}
              {t("pass.signOut")}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
