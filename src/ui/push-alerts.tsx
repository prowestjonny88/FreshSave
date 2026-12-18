import {tr} from "../locale.ts";
import { useEffect, useRef, useState } from "react";
import {
  disablePush, enablePush, getPushSubscription, needsHomeScreen, pushPublicKey,
  registerPushWorker, supportsWebPush, type PushSettings,
} from "../services/push.ts";
import { Button } from "./primitives.tsx";

export function PushAlerts({ settings }: { settings: PushSettings }) {
  const needsInstall = needsHomeScreen();
  const supported = supportsWebPush();
  const [enabled, setEnabled] = useState(false);
  const [blocked, setBlocked] = useState(supported && Notification.permission === "denied");
  const [checking, setChecking] = useState(supported && !needsInstall);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [worker, setWorker] = useState<ServiceWorkerRegistration>();
  const changing = useRef(false);

  useEffect(() => {
    if (!supported || needsInstall) return;
    let active = true;
    // Warm up the worker so enabling starts directly from the button gesture.
    if (pushPublicKey) {
      void registerPushWorker().then((registration) => {
        if (active) setWorker(registration);
      }).catch(() => {
        if (active) setError(tr("Couldn’t start push alerts. Reload to try again."));
      });
    }
    const refresh = async () => {
      if (!active || changing.current) return;
      setBlocked(Notification.permission === "denied");
      try {
        const subscription = await getPushSubscription();
        const isEnabled = subscription ? await settings.enabled(subscription.endpoint) : false;
        if (active && !changing.current) setEnabled(isEnabled);
      } catch {
        if (active) setError(tr("Couldn’t check push alerts. Reload to try again."));
      } finally {
        if (active) setChecking(false);
      }
    };
    void refresh();
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.removeEventListener("focus", refresh);
    };
  }, [needsInstall, settings, supported]);

  const message = needsInstall
    ? tr("Add FreshSave to your Home Screen, then open it there to turn on push alerts.")
    : !supported
      ? tr("Push alerts aren’t available in this browser.")
      : blocked
        ? tr("Allow notifications in your browser’s site settings to receive push alerts.")
        : enabled
          ? tr("This device can receive alerts while FreshSave is closed.")
          : !pushPublicKey
            ? tr("Push alerts aren’t set up in this environment.")
            : tr("Get reservation updates and food reminders even when FreshSave is closed.");

  async function change() {
    if (changing.current || (!enabled && !worker)) return;
    changing.current = true;
    setBusy(true);
    setError("");
    try {
      if (enabled) await disablePush(settings);
      else if (worker) await enablePush(settings, worker);
      setEnabled(!enabled);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tr("Couldn’t change push alerts. Try again."));
    } finally {
      changing.current = false;
      setBlocked(Notification.permission === "denied");
      setBusy(false);
    }
  }

  return (
    <div className="device-alerts">
      <b>{tr("Push alerts")}</b>
      <div className="device-alert-status" role="status">
        <span>{checking ? tr("Checking this device…") : message}</span>
      </div>
      {error && <p className="formerr" role="alert">{error}</p>}
      {(enabled || (pushPublicKey && supported && !needsInstall && !blocked)) && (
        <div className="row-acts">
          <Button className="btn sec" onClick={change} disabled={checking || (!enabled && !worker)} pending={busy}>
            {busy ? tr("Updating…") : enabled ? tr("Turn off push alerts") : tr("Turn on push alerts")}
          </Button>
        </div>
      )}
    </div>
  );
}
