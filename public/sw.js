// Service worker de IncluAula: guarda la interfaz para que abra sin conexión y se pueda instalar como app.
// Los datos de la API nunca se guardan en caché (privacidad): solo se cachea la "cáscara" de la aplicación.
const VERSION = 'incluaula-v16b';
const SHELL = ['/img/mark.png', '/img/logo.png', '/img/logo-login.png', '/img/icon-192.png', '/', '/index.html', '/css/app.css', '/js/main.js', '/js/core.js', '/js/qr.js', '/js/shell.js', '/js/auth.js', '/js/student.js', '/js/teacher.js', '/js/review.js', '/js/pages.js', '/js/admin.js', '/js/ops.js', '/js/plus.js', '/js/transcript.js', '/js/demo.js', '/icon.svg', '/manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  // red primero (para ver siempre la versión nueva); si no hay red, se usa lo guardado
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request).then((m) => m || caches.match('/index.html'))));
});
