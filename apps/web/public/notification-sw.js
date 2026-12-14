/**
 * Minimal service worker for mobile-friendly browser notifications (#BIT-457).
 * Chrome on Android requires notifications to be shown through a ServiceWorkerRegistration.
 */

function safeTargetUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.length === 0) return "/";
  try {
    const resolved = new globalThis.URL(rawUrl, globalThis.location.origin);
    return resolved.origin === globalThis.location.origin ? resolved.href : "/";
  } catch {
    return "/";
  }
}

async function openOrFocusClient(targetUrl) {
  const windowClients = await globalThis.clients.matchAll({ type: "window", includeUncontrolled: true });
  for (const client of windowClients) {
    if ("focus" in client) {
      if ("navigate" in client && client.url !== targetUrl) {
        try {
          await client.navigate(targetUrl);
        } catch {
          // Focusing the existing client still brings Bitig to the front if navigation is blocked.
        }
      }
      await client.focus();
      return;
    }
  }
  await globalThis.clients.openWindow(targetUrl);
}

globalThis.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = safeTargetUrl(event.notification.data?.url);
  event.waitUntil(openOrFocusClient(targetUrl));
});
