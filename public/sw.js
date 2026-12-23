// Service worker mínimo para que el portal se pueda instalar como app.
// No guarda nada en caché: el portal siempre muestra los datos al día.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
