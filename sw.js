/*
  Trukeka · sw.js · v0.22 · 2026-12-25
  Explicación: service worker. Pide siempre primero la versión nueva a la web y, si no
  hay conexión o la web no responde, abre la copia guardada en el móvil.
  v0.14: muestra las notificaciones y, al pulsarlas, abre la pantalla que toca.
*/
const CACHE = 'trukeka-v0.22';
const ARCHIVOS = ['./', 'index.html', 'estilos.css', 'app.js', 'config.js', 'vendor/supabase.js',
  'manifest.webmanifest', 'iconos/icono-192.png', 'iconos/icono-512.png', 'iconos/icono-180.png', 'iconos/insignia-96.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Archivos propios: primero la red (con 4 s de margen) y, si falla, la copia guardada.
// Supabase y las fotos no pasan por aquí.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const guardado = () => c.match(e.request, { ignoreSearch: true });
    try {
      const r = await Promise.race([
        fetch(e.request, { cache: 'no-cache' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('lento')), 4000)),
      ]);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    } catch (err) {
      return (await guardado()) || Response.error();
    }
  }));
});

// ---------- Notificaciones al móvil ----------
const esIOS = /iphone|ipad|ipod|macintosh/i.test(navigator.userAgent);
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch (err) { /* sin datos: aviso genérico */ }
  e.waitUntil((async () => {
    // Con la app delante ya se ve el aviso dentro. Apple obliga a mostrarla siempre.
    const abiertas = await self.clients.matchAll({ type: 'window' });
    if (!esIOS && abiertas.some(c => c.visibilityState === 'visible' && esApp(c.url))) return;
    await self.registration.showNotification(d.titulo || 'Trukeka', {
      body: d.texto || 'Tienes novedades', tag: d.etiqueta || 'trukeka', renotify: true,
      icon: 'iconos/icono-192.png', badge: 'iconos/insignia-96.png', lang: 'es',
      data: { enlace: d.enlace || '#/avisos' },
    });
  })());
});
function esApp(url) { return new URL(url).pathname.replace(/index\.html$/, '') === new URL(self.registration.scope).pathname; }
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const enlace = String((e.notification.data && e.notification.data.enlace) || '#/avisos');
  const destino = new URL(enlace, self.registration.scope);
  if (destino.origin !== location.origin) return;
  e.waitUntil((async () => {
    const app = enlace.startsWith('#/') && (await self.clients.matchAll({ type: 'window' })).find(c => esApp(c.url));
    if (!app) return self.clients.openWindow(destino.href);
    await app.focus();
    app.postMessage({ ir: enlace });
  })());
});
