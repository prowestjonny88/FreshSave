self.addEventListener("push", (event) => {
  let message;
  try {
    message = event.data?.json();
  } catch {
    // Show the fallback when a browser cannot read the payload.
  }
  event.waitUntil(self.registration.showNotification(message?.title || "FreshSave", {
    body: message?.body || "Open FreshSave to see your notifications.",
    icon: new URL("favicon.png", self.registration.scope).href,
    tag: message?.tag,
    data: { href: message?.href },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const href = event.notification.data?.href;
  const allowed = /^\/(?:notifications|inventory(?:\?item=[\w-]+)?|(?:batch|reservation)\/[\w-]+)$/;
  const destination = new URL(self.registration.scope);
  destination.hash = typeof href === "string" && allowed.test(href) ? href : "/notifications";
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(({ url }) => {
      const client = new URL(url);
      return client.origin === destination.origin && client.pathname === destination.pathname;
    });
    if (existing) {
      const updated = await existing.navigate(destination.href);
      if (updated) return updated.focus();
    }
    return self.clients.openWindow(destination.href);
  })());
});
