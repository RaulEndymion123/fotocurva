const V = 'fc-5', FILES = ['./', 'index.html', 'style.css', 'core.js', 'app.js', 'worker.js', 'analisi.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('fc-') && n !== V && n !== 'fc-shared').map(n => caches.delete(n)))).then(() => self.clients.claim())));
let shared = null; // foto condivisa, tenuta in memoria fino alla consegna alla pagina
self.addEventListener('message', e => { if (e.data !== 'foto') return; const f = shared; shared = null; e.ports[0].postMessage(f); if (f) e.waitUntil(caches.open('fc-shared').then(c => c.delete('foto'))); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (u.origin !== location.origin) return;
  if (e.request.method === 'POST' && u.pathname.endsWith('/condividi')) {
    e.respondWith((async () => {
      try {
        const f = (await e.request.formData()).getAll('foto').find(x => x && x.size);
        if (f) { shared = f; e.waitUntil(caches.open('fc-shared').then(async c => { await c.put('foto', new Response(f, { headers: { 'X-Name': encodeURIComponent(f.name || 'foto.jpg') } })); if (shared !== f) await c.delete('foto'); }).catch(() => { })); }
      } catch (x) { }
      return Response.redirect('./?shared=1', 303);
    })()); return;
  }
  if (e.request.method === 'GET') e.respondWith((async () => {
    const c = await caches.open(V), r = await c.match(e.request, { ignoreSearch: true }); if (r) return r;
    const n = await fetch(e.request); if (n.ok) e.waitUntil(c.put(e.request, n.clone())); return n; // si ripara da sola se la cache viene svuotata
  })());
});
