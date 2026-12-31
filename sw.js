// Offline shell only. Identities, contact lists, chat and files are never cached here.
const CACHE="ghostlink-v3.2-shell-4";
const SHELL=["./index.html","./manifest.json","./css/main.css","./css/crt.css","./css/layout.css","./css/responsive.css","./css/motion.css","./assets/favicon.svg","./assets/fonts/terminal.woff2","./assets/profile.png","./assets/panel.jpg","./assets/icons/icon-192.png","./assets/icons/icon-512.png","./vendor/peer.js","./vendor/qr.js","./vendor/trystero.js","./js/network.js","./js/identity.js","./js/presence.js","./js/transport.js","./js/relay.js","./js/file-legacy.js","./js/file-binary.js","./js/file-transfer.js","./js/app.js","./js/messaging.js","./js/reconnect.js","./js/notifications.js","./js/connection.js","./js/telemetry.js","./js/crt.js","./js/contacts.js","./js/bootstrap.js"];
const urls=new Set(SHELL.map(p=>new URL(p,self.registration.scope).href));
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL))));
self.addEventListener("activate",e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith("ghostlink-")&&k!==CACHE).map(k=>caches.delete(k))))));
self.addEventListener("fetch",e=>{
 if(e.request.method!=="GET"||new URL(e.request.url).origin!==location.origin)return;
 const nav=e.request.mode==="navigate"&&new URL(e.request.url).pathname.startsWith(new URL(self.registration.scope).pathname);
 if(!nav&&!urls.has(e.request.url))return;
 // Prefer fresh versions on GitHub Pages; fall back only if offline.
 e.respondWith(fetch(e.request).then(async r=>{if(r.ok){const cache=await caches.open(CACHE);await cache.put(nav?new URL("./index.html",self.registration.scope).href:e.request,r.clone())}return r}).catch(async()=>{const cache=await caches.open(CACHE);return (await cache.match(nav?"./index.html":e.request))||Response.error()}));
});

self.addEventListener("notificationclick",e=>{
 e.notification.close();
 e.waitUntil((async()=>{
  const scope=new URL(self.registration.scope);
  const windows=await clients.matchAll({type:"window",includeUncontrolled:true});
  const target=windows.find(c=>{const url=new URL(c.url);return url.origin===scope.origin&&url.pathname.startsWith(scope.pathname)});
  if(target)return target.focus();
  return clients.openWindow(scope.href);
 })());
});
