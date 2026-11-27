// Service worker : application installable + fonctionnement hors ligne de l'interface.
// Stratégie « réseau d'abord » : toujours la dernière version en ligne, la copie en cache sinon.
const CACHE = 'jarvis-v20';
const SHELL = ['./', 'index.html', 'css/style.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/storage.js', 'js/diag.js', 'js/hud.js', 'js/voice.js', 'js/recognition.js', 'js/clap.js', 'js/weather.js', 'js/tools.js', 'js/extension.js', 'js/holo.js', 'js/daily.js', 'js/camera.js',
  'js/media.js', 'js/modes.js', 'js/vision.js', 'js/presence.js', 'js/brain.js', 'js/websearch.js', 'js/intents.js', 'js/hands.js', 'js/hand-worker.js', 'js/vendor/vision_bundle.js', 'js/app.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // API, radios, CDN : directement au réseau
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('index.html')))
  );
});

// Clic sur une notification de Jarvis (minuteur, rappel, alerte) : on ramène l'onglet de Jarvis au premier plan
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const w = list.find((c) => c.url.startsWith(self.registration.scope));
    return w ? w.focus() : self.clients.openWindow(self.registration.scope);
  }));
});
