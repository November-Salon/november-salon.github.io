/* نوفمبر: إشعارات فقط (ما يخزن الصفحات، عشان التحديثات توصل على طول) */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
async function cfg(k, v){
  const c = await caches.open("nov-cfg");
  if(v !== undefined){ await c.put("/_cfg/" + k, new Response(JSON.stringify(v))); return v; }
  const r = await c.match("/_cfg/" + k); return r ? r.json() : null;
}
self.addEventListener("message", e => { if(e.data && e.data.api) e.waitUntil(cfg("api", e.data.api)); });
self.addEventListener("push", e => e.waitUntil((async () => {
  let items = [];
  try{
    const api = await cfg("api"), since = (await cfg("since")) || 0;
    if(api){
      const j = await (await fetch(api + "?action=inbox&since=" + since + "&t=" + Date.now())).json();
      items = (j && j.items) || [];
      if(items.length) await cfg("since", Math.max(...items.map(x => x.at)));
    }
  }catch(err){}
  if(!items.length) items = [{id: "x" + Date.now(), title: "نوفمبر", body: "عندك تنبيه جديد، افتحي التطبيق", url: "/"}];
  await Promise.all(items.map(n => self.registration.showNotification(n.title, {body: n.body, tag: n.id, icon: "/icon-192.png", badge: "/icon-192.png", data: {url: n.url || "/"}, lang: "ar", dir: "rtl"})));
})()));
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({type: "window", includeUncontrolled: true});
    if(all.length){ return all[0].focus(); }
    return self.clients.openWindow((e.notification.data && e.notification.data.url) || "/");
  })());
});
