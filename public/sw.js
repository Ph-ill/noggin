// Keep shared content in memory until the receiving window is ready.
const pending = new Map();
self.addEventListener("install", (e) => e.waitUntil(self.skipWaiting()));
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (
    u.origin !== self.location.origin ||
    u.pathname !== "/share" ||
    e.request.method !== "POST"
  )
    return;
  e.respondWith(
    (async () => {
      const data = await e.request.formData(),
        id = crypto.randomUUID();
      pending.set(id, {
        body: [
          ...new Set(
            ["title", "text", "url"].map((k) => data.get(k)).filter(Boolean),
          ),
        ].join("\n"),
        file: data.get("file"),
      });
      setTimeout(() => pending.delete(id), 120000);
      return Response.redirect(new URL("/?share=" + id, u), 303);
    })(),
  );
});
self.addEventListener("message", (e) => {
  if (e.data?.share) {
    e.source.postMessage(pending.get(e.data.share) || {});
    pending.delete(e.data.share);
  }
});
