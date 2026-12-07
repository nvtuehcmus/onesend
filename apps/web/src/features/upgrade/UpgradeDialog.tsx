import type { OrderResponse, PassView } from "@onesend/shared/contract";
import { ApiErrorCode, formatPassKey, plusPrice } from "@onesend/shared/contract";
import type { FormEvent, ReactNode } from "react";
import { useEffect, useState } from "react";

import {
  Alert,
  Button,
  CopyButton,
  Field,
  Modal,
  Progress,
  RubberStamp,
  Spinner,
  TextInput,
} from "../../components/ui";
import { api } from "../../lib/api";
import { track } from "../../lib/analytics";
import { withBotCheck } from "../../lib/clearance";
import { deviceLabel } from "../../lib/device";
import { errorText, isApiError } from "../../lib/errors";
import { formatBytes, formatDateTime, formatTimeLeft, formatVnd, percent } from "../../lib/format";
import type { Translate } from "../../lib/i18n";
import { durationUnits, translate, useI18n } from "../../lib/i18n";
import type { PassState } from "../../lib/pass";
import { activatePass, finishOrder, refreshPass, signOutPass, usePass } from "../../lib/pass";
import { clearPendingOrder, loadPendingOrder, savePendingOrder } from "../../lib/store";
import { PaySheet } from "../pay/PaySheet";
import { useNow } from "../session/use-session";
import type { PlusChoice, SellingConfig } from "./parts";
import { Benefits, dayText, DeviceList, firstChoice, PlusChooser } from "./parts";
import { TransferPayment } from "./TransferPayment";

/** How often the page asks whether a transfer has arrived. */
const PAYMENT_POLL_MS = 5000;

type Step =
  /** The plan: what it gives, and the days and space to buy it for. */
  | { name: "plans" }
  | { name: "checkout"; order: OrderResponse }
  /** A new key was paid for and is active here. */
  | { name: "bought"; key: string }
  | { name: "enter" }
  /** The key is on all the devices it allows; one must be signed out first. */
  | { name: "full"; key: string; view: PassView }
  | { name: "manage" };

const LINK = "font-semibold text-blue underline decoration-[1.5px] underline-offset-4";

/**
 * Everything about the paid plan, in one dialog: what it gives, buying it,
 * the key it comes as, and the devices the key is active on. On the pay page
 * it is a sheet, and no more than buying it.
 */
export function UpgradeDialog({
  config,
  chat,
  onClose,
}: {
  config: SellingConfig;
  /** On the pay page: the conversation it is bought in, which is told once it is paid. */
  chat?: { ref: string | undefined };
  /** In the dialog. */
  onClose?: () => void;
}) {
  const { t, locale } = useI18n();
  const pass = usePass();
  const { upgrade } = config;
  const [step, setStep] = useState<Step>(() => {
    if (pass.status === "ready" || pass.status === "unknown") return { name: "manage" };
    return { name: "plans" };
  });
  const [choice, setChoice] = useState<PlusChoice>(() => firstChoice(upgrade));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyText, setKeyText] = useState("");
  const now = useNow(60_000);
  const go = (next: Step) => {
    setError(null);
    setStep(next);
  };
  /** Runs one action of the dialog, showing what went wrong if it fails. */
  const run = (action: () => Promise<void>, onError?: (failure: unknown) => boolean) => {
    setBusy(true);
    setError(null);
    action()
      .catch((failure: unknown) => {
        if (!onError?.(failure)) setError(errorText(t, failure));
      })
      .finally(() => setBusy(false));
  };

  const buy = () =>
    run(async () => {
      const order = await withBotCheck(() => api.createOrder({ ...choice, chatRef: chat?.ref }));
      // A transfer may take a while: the browser keeps the order and its key until it arrives.
      if (order.payment.kind === "transfer") await savePendingOrder(order).catch(() => undefined);
      track("begin_checkout", { currency: "VND", value: order.amountVnd });
      go({ name: "checkout", order });
    });

  const pay = (order: OrderResponse) =>
    run(async () => {
      await api.simulatePayment(order.orderId);
      await finishOrder(order);
      go({ name: "bought", key: order.key });
    });

  const forget = () => {
    void clearPendingOrder().catch(() => undefined);
    go({ name: "plans" });
  };

  // An order this browser keeps, still waiting for its transfer, is where the dialog opens.
  useEffect(() => {
    let live = true;
    loadPendingOrder().then(
      (order) => {
        if (!live || !order) return;
        setStep((current) => {
          if (current.name === "plans" || current.name === "manage") {
            return { name: "checkout", order };
          }
          return current;
        });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  // While a transfer is awaited, ask whether it has arrived: every few seconds,
  // and at once when the person comes back from their banking app.
  let awaited: OrderResponse | null = null;
  if (step.name === "checkout" && step.order.payment.kind === "transfer") awaited = step.order;
  useEffect(() => {
    if (!awaited) return;
    const order = awaited;
    // `t` is a new function on every render; the locale is what it depends on.
    const say: Translate = (key, values) => translate(locale, key, values);
    let stopped = false;
    let asking = false;
    const check = () => {
      if (stopped || asking || document.visibilityState === "hidden") return;
      asking = true;
      api
        .orderStatus(order.orderId)
        .then(async ({ state }) => {
          if (stopped || state !== "paid") return;
          stopped = true;
          try {
            await finishOrder(order);
            track("purchase", { currency: "VND", value: order.amountVnd });
            setError(null);
            setStep({ name: "bought", key: order.key });
          } catch (failure) {
            // Paid, but not active here yet: say why, and try again on the next round.
            stopped = false;
            setError(errorText(say, failure));
          }
        })
        .catch((failure: unknown) => {
          if (stopped || !isApiError(failure, ApiErrorCode.notFound)) return;
          // The order is no longer kept (unpaid for too long).
          stopped = true;
          void clearPendingOrder().catch(() => undefined);
          setStep({ name: "plans" });
          setError(say("checkout.gone", { reference: order.reference }));
        })
        .finally(() => {
          asking = false;
        });
    };
    check();
    const timer = window.setInterval(check, PAYMENT_POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [awaited, locale]);

  const activate = (event: FormEvent) => {
    event.preventDefault();
    const key = keyText;
    run(
      async () => {
        await activatePass(key, deviceLabel());
        go({ name: "manage" });
      },
      (failure) => {
        if (isApiError(failure, ApiErrorCode.accessDenied)) {
          setError(t("activate.wrong"));
          return true;
        }
        if (isApiError(failure, ApiErrorCode.limitDevices)) {
          api.lookupPass(key).then(
            (view) => go({ name: "full", key, view }),
            (lookupFailure: unknown) => setError(errorText(t, lookupFailure)),
          );
          return true;
        }
        return false;
      },
    );
  };

  let title: string;
  let body: ReactNode;
  let footer: ReactNode;
  const leave = (label: string, variant?: "secondary") =>
    onClose && (
      <Button variant={variant} onClick={onClose}>
        {label}
      </Button>
    );
  const cancel = leave(t("common.cancel"), "secondary");

  switch (step.name) {
    case "plans": {
      title = t("upgrade.title");
      const forSale = upgrade.payment !== "none";
      body = (
        <>
          {!chat && (
            <>
              <p>{t("upgrade.lead", { devices: upgrade.passDevices })}</p>
              <Benefits config={config} choice={choice} />
            </>
          )}
          <PlusChooser
            upgrade={upgrade}
            choice={choice}
            now={now}
            brief={Boolean(chat)}
            onChange={setChoice}
          />
          {pass.status === "ready" && pass.view.state === "active" && (
            <p className="text-[0.85rem] text-ink-3">{t("upgrade.replaces")}</p>
          )}
          {upgrade.payment === "none" && <Alert tone="info">{t("upgrade.notForSale")}</Alert>}
          {error && <Alert>{error}</Alert>}
          {!chat && (
            <>
              <p className="text-[0.85rem] text-ink-3">{t("upgrade.newSessionsOnly")}</p>
              <p>
                {t("upgrade.haveKey")}{" "}
                <button type="button" className={LINK} onClick={() => go({ name: "enter" })}>
                  {t("upgrade.enterKey")}
                </button>
              </p>
            </>
          )}
        </>
      );
      footer = (
        <>
          {cancel}
          <Button disabled={!forSale || busy} onClick={buy}>
            {busy && <Spinner />}
            {t("upgrade.buy", {
              price: formatVnd(plusPrice(upgrade.price, choice.days, choice.storageBytes), locale),
            })}
          </Button>
        </>
      );
      break;
    }

    case "checkout": {
      const { order } = step;
      const plan = `${t("upgrade.col.plus")} · ${dayText(t, order.days)} · ${formatBytes(order.storageBytes, locale)}`;
      title = t("checkout.title");
      if (chat) title = plan;
      if (order.payment.kind === "transfer") {
        body = (
          <>
            {!chat && <p className="text-ink">{plan}</p>}
            <TransferPayment payment={order.payment} brief={Boolean(chat)} />
            {error && <Alert>{error}</Alert>}
          </>
        );
        footer = (
          <>
            {chat && (
              <p
                role="status"
                className="mr-auto flex items-center gap-2 text-[0.8rem] leading-snug text-ink-2"
              >
                <Spinner />
                {t("checkout.waiting")}
              </p>
            )}
            <Button variant="ghost" onClick={forget}>
              {t("checkout.forget")}
            </Button>
            {leave(t("common.close"), "secondary")}
          </>
        );
        break;
      }
      body = (
        <>
          <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-6 gap-y-2.5 border-t-2 border-ink pt-4">
            <dt className="caps text-ink-3">{t("checkout.reference")}</dt>
            <dd data-testid="order-reference" className="code text-[1.05rem] text-ink">
              {order.reference}
            </dd>
            <dt className="caps text-ink-3">{t("checkout.plan")}</dt>
            <dd className="text-ink">{plan}</dd>
            <dt className="caps text-ink-3">{t("checkout.amount")}</dt>
            <dd className="font-mono text-[1.05rem] font-semibold text-ink">
              {formatVnd(order.amountVnd, locale)}
            </dd>
          </dl>
          {order.payment.kind === "simulated" && (
            <p className="border-[1.5px] border-manila-ink/45 bg-manila px-3.5 py-3 text-manila-ink">
              {t("checkout.simulated")}
            </p>
          )}
          {error && <Alert>{error}</Alert>}
        </>
      );
      footer = (
        <>
          {cancel}
          <Button disabled={busy} onClick={() => pay(order)}>
            {busy && <Spinner />}
            {busy && t("checkout.paying")}
            {!busy && t("checkout.pay")}
          </Button>
        </>
      );
      break;
    }

    case "bought": {
      title = t("bought.title");
      body = (
        <>
          <RubberStamp>{t("bought.stamp")}</RubberStamp>
          <div className="flex flex-wrap items-center gap-3 border-t-2 border-ink pt-4">
            <p
              data-testid="pass-key"
              className="code text-[1.2rem] break-all text-ink sm:text-[1.45rem]"
            >
              {step.key}
            </p>
            <CopyButton text={step.key} label={t("share.copy")} copiedLabel={t("share.copied")} />
          </div>
          <p>{t("bought.body", { devices: upgrade.passDevices })}</p>
          <p className="border-[1.5px] border-manila-ink/45 bg-manila px-3.5 py-3 font-medium text-manila-ink">
            {t("bought.lost")}
          </p>
        </>
      );
      footer = leave(t("bought.done"));
      break;
    }

    case "enter": {
      title = t("activate.title");
      body = (
        <>
          <form id="activate-key" onSubmit={activate} className="space-y-4">
            <Field label={t("activate.key")}>
              <TextInput
                name="pass-key"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX"
                maxLength={24}
                value={keyText}
                onChange={(event) => setKeyText(formatPassKey(event.target.value))}
                className="font-mono tracking-wide"
              />
            </Field>
            {error && <Alert>{error}</Alert>}
          </form>
          <p>
            <button type="button" className={LINK} onClick={() => go({ name: "plans" })}>
              {t("activate.back")}
            </button>
          </p>
        </>
      );
      footer = (
        <>
          {cancel}
          <Button type="submit" form="activate-key" disabled={busy || keyText.length === 0}>
            {busy && <Spinner />}
            {busy && t("activate.working")}
            {!busy && t("activate.submit")}
          </Button>
        </>
      );
      break;
    }

    case "full": {
      const { key, view } = step;
      title = t("full.title", { count: view.devices.length });
      body = (
        <>
          <p>{t("full.body")}</p>
          <FreeADevice
            keyText={key}
            view={view}
            onDone={() => go({ name: "manage" })}
            onError={(failure) => setError(errorText(t, failure))}
          />
          {error && <Alert>{error}</Alert>}
        </>
      );
      footer = cancel;
      break;
    }

    case "manage": {
      title = t("pass.title");
      body = (
        <ManagePass
          pass={pass}
          onBuyAnother={() => go({ name: "plans" })}
          onSignedOut={() => go({ name: "plans" })}
        />
      );
      footer = leave(t("common.close"));
      break;
    }
  }

  if (!onClose) {
    return (
      <PaySheet title={title} footer={footer}>
        {body}
      </PaySheet>
    );
  }
  return (
    <Modal open wide title={title} onClose={onClose} footer={footer}>
      {body}
    </Modal>
  );
}

/** Signs out one of a key's devices with the key itself, then activates the key here. */
function FreeADevice({
  keyText,
  view,
  onDone,
  onError,
}: {
  keyText: string;
  view: PassView;
  onDone: () => void;
  onError: (failure: unknown) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const signOut = (deviceId: string) => {
    setBusy(deviceId);
    api
      .revokePassDevice(deviceId, { key: keyText })
      .then(() => activatePass(keyText, deviceLabel()))
      .then(onDone, onError)
      .finally(() => setBusy(null));
  };
  return <DeviceList devices={view.devices} busy={busy} onSignOut={signOut} />;
}

/** The key this device holds: when it ends, its space, its devices, and the key itself. */
function ManagePass({
  pass,
  onBuyAnother,
  onSignedOut,
}: {
  pass: PassState;
  onBuyAnother: () => void;
  onSignedOut: () => void;
}) {
  const { t, locale } = useI18n();
  const now = useNow(60_000);
  const [shown, setShown] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (pass.status === "unknown") {
    return (
      <>
        <Alert tone="warning">{t("pass.unknown")}</Alert>
        <Button variant="secondary" onClick={() => void refreshPass()}>
          {t("common.retry")}
        </Button>
      </>
    );
  }
  if (pass.status !== "ready") return null;

  const { view } = pass;
  const groups = pass.key.split("-");
  const masked = groups
    .map((group, index) => {
      if (index === groups.length - 1) return group;
      return "••••";
    })
    .join("-");
  const act = (id: string, action: () => Promise<void>, after?: () => void) => {
    setBusy(id);
    setError(null);
    action()
      .then(after, (failure: unknown) => setError(errorText(t, failure)))
      .finally(() => setBusy(null));
  };

  return (
    <>
      {view.state === "expired" && <RubberStamp>{t("pass.expiredStamp")}</RubberStamp>}
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-6 gap-y-3 border-t-2 border-ink pt-4">
        <dt className="caps text-ink-3">{t("pass.expiresAt")}</dt>
        <dd className="text-ink">
          <span className="font-mono">{formatDateTime(view.expiresAt, locale)}</span>
          {view.state === "active" && (
            <span className="ml-2 text-ink-3">
              {t("pass.left", { left: formatTimeLeft(view.expiresAt - now, durationUnits(t)) })}
            </span>
          )}
        </dd>
        <dt className="caps text-ink-3">{t("pass.storage")}</dt>
        <dd className="space-y-1.5">
          <span className="font-mono text-ink">
            {formatBytes(view.storage.used, locale)} / {formatBytes(view.storage.max, locale)}
          </span>
          <Progress value={percent(view.storage.used, view.storage.max)} state="done" />
        </dd>
        <dt className="caps text-ink-3">{t("pass.key")}</dt>
        <dd className="flex flex-wrap items-center gap-2">
          <span data-testid="pass-key" className="code text-ink">
            {shown && pass.key}
            {!shown && masked}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setShown(!shown)}>
            {shown && t("pass.hide")}
            {!shown && t("pass.show")}
          </Button>
          <CopyButton text={pass.key} label={t("share.copy")} copiedLabel={t("share.copied")} />
        </dd>
      </dl>

      <div>
        <p className="caps mb-1.5 text-ink-2">
          {t("pass.devices")} · {view.devices.length}/{view.maxDevices}
        </p>
        <DeviceList
          devices={view.devices}
          busy={busy}
          onSignOut={(deviceId) =>
            act(deviceId, async () => {
              await api.revokePassDevice(deviceId, { token: pass.token });
              await refreshPass();
            })
          }
        />
      </div>
      {error && <Alert>{error}</Alert>}

      <div className="flex flex-wrap gap-2.5 pt-1">
        <Button onClick={onBuyAnother}>{t("pass.buyAnother")}</Button>
        <Button
          variant="danger"
          disabled={busy !== null}
          onClick={() => act("self", signOutPass, onSignedOut)}
        >
          {busy === "self" && <Spinner />}
          {t("pass.signOutHere")}
        </Button>
      </div>
    </>
  );
}
