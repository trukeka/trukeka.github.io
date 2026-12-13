/*
  Trukeka · sw.js · v0.02 · 2026-12-13
  Explicación: service worker. Guarda la app en el móvil para que abra aunque la web
  de origen no cargue, y se actualiza sola en segundo plano.
*/
const CACHE = 'trukeka-v0.02';
const ARCHIVOS = ['./', 'index.html', 'estilos.css', 'app.js', 'config.js', 'vendor/supabase.js',
  'manifest.webmanifest', 'iconos/icono-192.png', 'iconos/icono-512.png', 'iconos/icono-180.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
// Archivos propios: primero la caché y se actualiza por detrás. Supabase y fotos: siempre red.
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async c => {
    const guardado = await c.match(e.request, { ignoreSearch: true });
    const red = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => guardado);
    return guardado || red;
  }));
});
