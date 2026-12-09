import type { FocusEvent } from "react";
import { useEffect, useState } from "react";

import type { P2p, P2pDevice, P2pSnapshot } from "../../modules/transfer";
import { MAX_DEVICE_NAME } from "../../modules/transfer";
import { ModeTabs } from "../../shared/components/ModeTabs";
import { Alert, Button, Field, Modal, Sheet, Spinner, TextInput } from "../../shared/components/ui";
import { stopAnalytics, track } from "../../shared/lib/analytics";
import { deviceLabel } from "../../shared/lib/device";
import { useI18n } from "../../shared/lib/i18n";
import { homePath, navigate } from "../../shared/lib/router";
import { useTitle } from "../../shared/lib/title";
import { Connected } from "./Connected";
import { deviceName, saveDeviceName } from "./device-name";
import { DeviceStamp, toneOf } from "./DeviceStamp";
import { useP2p } from "./use-p2p";

export function P2pPage() {
  const { t } = useI18n();
  useTitle(t("seo.p2pTitle"));
  const [me, setMe] = useState<{ name: string; label: string } | null>(null);
  const [supported, setSupported] = useState(true);
  useEffect(() => {
    setMe({ name: deviceName(t), label: deviceLabel() });
    setSupported("RTCPeerConnection" in window);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { p2p, snapshot, restart } = useP2p(me?.name ?? null);
  const connected = snapshot.connection !== null;
  useEffect(() => {
    if (!connected) return;
    track("p2p_connect");
    stopAnalytics();
  }, [connected]);

  if (snapshot.connection) {
    return <Connected connection={snapshot.connection} onLeave={restart} />;
  }

  const rename = (name: string) => {
    if (!me) return;
    saveDeviceName(name);
    setMe({ ...me, name });
  };

  const asking = snapshot.devices.find((device) => device.request === "received");
  return (
    <Sheet>
      <h1 className="sr-only">{t("p2p.title")}</h1>
      <ModeTabs mode="p2p" />
      <div className="mt-7 grid gap-x-10 gap-y-8 md:grid-cols-[minmax(0,3fr)_minmax(0,8fr)]">
        <div>
          <p className="caps text-ink-3">{t("p2p.thisDevice")}</p>
          <div className="mt-3 flex items-start gap-5 md:flex-col">
            <DeviceStamp name={me?.name ?? ""} label={me?.label ?? ""} />
            {me && <NameField key={me.name} name={me.name} onRename={rename} />}
          </div>
        </div>
        <div className="min-w-0">
          {supported && <Nearby snapshot={snapshot} p2p={p2p} />}
          {!supported && <Alert>{t("p2p.unsupported")}</Alert>}
        </div>
      </div>
      {asking && (
        <Modal
          key={asking.id}
          open
          title={t("p2p.asks", { name: asking.name })}
          onClose={() => p2p?.decline(asking.id)}
          footer={
            <>
              <Button variant="secondary" onClick={() => p2p?.decline(asking.id)}>
                {t("p2p.decline")}
              </Button>
              <Button onClick={() => p2p?.connect(asking.id)}>{t("p2p.accept")}</Button>
            </>
          }
        >
          <div className="flex items-center gap-5">
            <DeviceStamp name={asking.name} label={asking.label} tone={toneOf(asking.id)} />
            <p>{t("p2p.asksHint")}</p>
          </div>
        </Modal>
      )}
    </Sheet>
  );
}

function NameField({ name, onRename }: { name: string; onRename: (name: string) => void }) {
  const { t } = useI18n();
  const onBlur = (event: FocusEvent<HTMLInputElement>) => {
    const typed = event.target.value.trim();
    if (typed) onRename(typed);
    else event.target.value = name;
  };
  return (
    <Field label={t("p2p.name")}>
      <TextInput
        name="device-name"
        autoComplete="off"
        spellCheck={false}
        maxLength={MAX_DEVICE_NAME}
        defaultValue={name}
        onBlur={onBlur}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
      />
    </Field>
  );
}

function Nearby({ snapshot, p2p }: { snapshot: P2pSnapshot; p2p: P2p | null }) {
  const { t, locale } = useI18n();
  const { devices, unreachable } = snapshot;
  const none = devices.length === 0;
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-rule pb-2.5">
        <p className="caps text-ink-3">{t("p2p.nearby")}</p>
        <p className="flex items-center gap-2 text-[0.8rem] text-ink-3">
          <Spinner /> {t("p2p.searching")}
        </p>
      </div>
      {none && <p className="mt-4 text-ink-2">{t("p2p.howTo")}</p>}
      <ul className="mt-5 flex flex-wrap gap-x-5 gap-y-6">
        {devices.map((device) => (
          <Device
            key={device.id}
            device={device}
            onConnect={() => p2p?.connect(device.id)}
            onCancel={() => p2p?.decline(device.id)}
          />
        ))}
      </ul>
      {none && unreachable > 0 && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-[1.5px] border-manila-ink/45 bg-manila px-3.5 py-3 text-[0.9rem] leading-snug text-manila-ink">
          <p>{t("p2p.unreachable", { count: unreachable })}</p>
          <Button variant="secondary" size="sm" onClick={() => navigate(homePath(locale))}>
            {t("p2p.useCode")}
          </Button>
        </div>
      )}
    </>
  );
}

function Device({
  device,
  onConnect,
  onCancel,
}: {
  device: P2pDevice;
  onConnect: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const waiting = device.request === "sent";
  return (
    <li data-testid="device" className="flex flex-col items-center gap-3">
      <div onClick={onConnect} className="cursor-pointer">
        <DeviceStamp large name={device.name} label={device.label} tone={toneOf(device.id)} />
      </div>
      {device.request === "refused" && (
        <p className="text-[0.8rem] text-red-ink">{t("p2p.refused")}</p>
      )}
      {waiting && (
        <>
          <p className="flex items-center gap-2 text-[0.8rem] text-ink-3">
            <Spinner /> {t("p2p.waiting")}
          </p>
          <Button variant="ghost" size="sm" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        </>
      )}
      {!waiting && (
        <Button
          variant="secondary"
          size="sm"
          aria-label={`${t("p2p.connect")} ${device.name}`}
          onClick={onConnect}
        >
          {t("p2p.connect")}
        </Button>
      )}
    </li>
  );
}
