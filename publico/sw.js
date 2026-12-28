/* Llavero de Nexos: guarda la puerta y la app cifrada para que abran sin internet */
const CACHE = 'llavero-v6', PAQ = 'llavero-paquetes';
const BASE = new URL('./', self.location).pathname;
const ARCHIVOS = ['./', './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const ks = await caches.keys(), abierta = ks.some((k) => /^llavero-v[1-4]$/.test(k));
  await Promise.all(ks.filter((k) => k !== CACHE && k !== PAQ).map((k) => caches.delete(k)));
  await self.clients.claim();
  // Un equipo que abrió la versión anterior a las cuentas la tiene en pantalla: se le pone la nueva sin que recargue.
  // Sin esperar la respuesta: la página nueva necesita que esto ya haya terminado.
  if (abierta) for (const c of await self.clients.matchAll({ type: 'window' })) { const u = new URL(c.url); u.searchParams.set('v', '6'); c.navigate(u.href).catch(() => {}); }
})()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.pathname.startsWith(BASE) || u.pathname.startsWith(BASE + 'api/')) return;
  if (u.pathname.startsWith(BASE + 'paquetes/')) {   // cada versión tiene su nombre: no cambia nunca
    e.respondWith(caches.open(PAQ).then(async (c) => {
      const g = await c.match(e.request); if (g) return g;
      const r = await fetch(e.request);
      if (r.ok) { const nom = u.pathname.split('/').pop().split('-')[0]; for (const k of await c.keys()) if (k.url.includes('/paquetes/' + nom + '-')) await c.delete(k); await c.put(e.request, r.clone()); }
      return r;
    }));
    return;
  }
  const abre = e.request.mode === 'navigate', pide = abre ? './' : e.request;
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const g = await c.match(pide, { ignoreSearch: true });
    const red = fetch(e.request).then((r) => { if (r.ok && !r.redirected) { const p = c.put(pide, r.clone()); try { e.waitUntil(p); } catch (x) { } } return r; });
    if (!g) return red.catch(() => Response.error());
    if (!abre) { red.catch(() => {}); return g; }
    // La página llega siempre al día. La guardada queda para cuando no hay internet, el servidor falla o la señal no responde en 3 segundos.
    return Promise.race([red.then((r) => (r.ok || r.type === 'opaqueredirect' ? r : g), () => g), new Promise((k) => setTimeout(() => k(g), 3000))]);
  }));
});
