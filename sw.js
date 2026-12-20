/*
  Trukeka · sw.js · v0.08 · 2026-12-21
  Explicación: service worker. Pide siempre primero la versión nueva a la web y, si no
  hay conexión o la web no responde, abre la copia guardada en el móvil.
*/
const CACHE = 'trukeka-v0.08';
const ARCHIVOS = ['./', 'index.html', 'estilos.css', 'app.js', 'config.js', 'vendor/supabase.js',
  'manifest.webmanifest', 'iconos/icono-192.png', 'iconos/icono-512.png', 'iconos/icono-180.png'];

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
