export interface PushSettings {
  enabled(endpoint: string): Promise<boolean>;
  save(subscription: PushSubscriptionJSON): Promise<void>;
  remove(endpoint: string): Promise<void>;
}

export const pushPublicKey: string = import.meta.env.VITE_WEB_PUSH_PUBLIC_KEY || "";
const scope = () => new URL(import.meta.env.BASE_URL, document.baseURI);

export const supportsWebPush = () =>
  window.isSecureContext && "Notification" in window && "serviceWorker" in navigator &&
  "PushManager" in window;

export function needsHomeScreen() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return ios && !matchMedia("(display-mode: standalone)").matches &&
    !(navigator as Navigator & { standalone?: boolean }).standalone;
}

export async function registerPushWorker() {
  const base = scope();
  const registration = await navigator.serviceWorker.register(new URL("push-worker.js", base), { scope: base.href });
  if (registration.active) return registration;
  const worker = registration.installing ?? registration.waiting;
  if (!worker) throw new Error("Couldn’t start push alerts on this device.");
  return new Promise<ServiceWorkerRegistration>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timeout);
      worker.removeEventListener("statechange", check);
    };
    const fail = () => {
      stop();
      reject(new Error("Couldn’t start push alerts on this device."));
    };
    const check = () => {
      if (worker.state === "activated") {
        stop();
        resolve(registration);
      } else if (worker.state === "redundant") fail();
    };
    const timeout = setTimeout(fail, 8000);
    worker.addEventListener("statechange", check);
    check();
  });
}

export async function getPushSubscription() {
  if (!supportsWebPush()) return null;
  const registration = await navigator.serviceWorker.getRegistration(scope().href);
  return registration?.pushManager.getSubscription();
}

export async function enablePush(settings: PushSettings, registration: ServiceWorkerRegistration) {
  const key = Uint8Array.from(
    atob(pushPublicKey.replace(/-/g, "+").replace(/_/g, "/")),
    (character) => character.charCodeAt(0),
  );
  try {
    // subscribe requests permission directly from the user's click, including on iOS.
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key,
    });
    await settings.save(subscription.toJSON());
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "InvalidStateError") {
      const existing = await registration.pushManager.getSubscription();
      if (existing && await settings.enabled(existing.endpoint)) {
        await settings.remove(existing.endpoint);
        await existing.unsubscribe();
        throw new Error("The push configuration changed. Turn on push alerts again to reconnect.");
      }
    }
    throw cause;
  }
}

export async function disablePush(settings: PushSettings) {
  const subscription = await getPushSubscription();
  if (subscription && await settings.enabled(subscription.endpoint)) {
    await settings.remove(subscription.endpoint);
    await subscription.unsubscribe().catch(() => false);
  }
}
