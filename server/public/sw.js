/* Lets the app open without a connection: use the server when it answers, or the last copy when it doesn't */
const KEEP = 'nested-sheets', FILES = ['./', 'style.css', 'engine.js', 'series.js', 'graphs.js', 'folder.js', 'sync.js', 'app.js', 'server-db.js', 'icon.png', 'app.webmanifest'];
addEventListener('install', e => e.waitUntil(caches.open(KEEP).then(c => c.addAll(FILES)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || /\/(api\/|login|logout)/.test(u.pathname)) return;
  e.respondWith((async () => { const c = await caches.open(KEEP); try { const r = await fetch(e.request, { signal: AbortSignal.timeout(4000) }); if (r.ok && !r.redirected) c.put(e.request, r.clone()); else if (r.status >= 500) throw 0; return r; } catch (x) { return (await c.match(e.request)) || Response.error(); } })());
});
