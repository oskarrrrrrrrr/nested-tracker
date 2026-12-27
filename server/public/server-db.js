/* Connects the app's sync to this server. It offers the same few calls as Claude's storage, so sync.js works with either. */
window.homeServer = (() => {
  const docs = new Map(), subs = []; let loaded = false;
  const shot = p => ({ metadata: { fromCache: false }, docs: [...docs].filter(([k]) => k.startsWith(p + '/')).map(([k, v]) => ({ id: k.slice(p.length + 1), metadata: { hasPendingWrites: false }, data: () => v })) });
  const tell = p => { for (const s of subs) if (!p || s.p === p) s.next(shot(s.p)); };
  const signIn = () => { if (!leaving) { leaving = true; location.href = 'login'; } }; let leaving = false;   // changes made meanwhile are already saved on the device
  (function listen() {
    const es = new EventSource('api/events');
    es.addEventListener('state', e => { docs.clear(); for (const [k, v] of JSON.parse(e.data)) docs.set(k, v); loaded = true; tell(); });
    es.addEventListener('change', e => { const { id, doc } = JSON.parse(e.data); if (doc) docs.set(id, doc); else docs.delete(id); tell(id.split('/')[0]); });
    es.onerror = () => { if (es.readyState !== 2) return; setTimeout(listen, 4000); fetch('api/me').then(r => { if (r.status === 401) signIn(); }, () => {}); };
  })();
  async function write(id, doc) { let r; try { r = await fetch('api/doc', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nested-sheets': '1' }, body: JSON.stringify({ id, doc }), signal: AbortSignal.timeout(15000) }); } catch (e) { throw { code: 'unavailable' }; } if (r.status === 401) { signIn(); throw { code: 'unavailable' }; } if (!r.ok) throw { code: r.status < 500 && r.status !== 429 && r.status !== 408 ? 'invalid_argument' : 'unavailable' }; }
  const db = { collection: path => { const p = path.split('/').pop(); return { doc: id => ({ set: d => write(p + '/' + id, d), delete: () => write(p + '/' + id, null) }), onSnapshot: next => { subs.push({ p, next }); if (loaded) next(shot(p)); return () => {}; } }; } };
  if ('serviceWorker' in navigator && isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
  /* Log out and remove the copy of the data kept on this device */
  async function logOut() {
    const r = await fetch('logout', { method: 'POST', headers: { 'x-nested-sheets': '1' } }); if (!r.ok) throw new Error('failed'); leaving = true;
    localStorage.clear(); for (const k of await (self.caches ? caches.keys() : []) || []) await caches.delete(k); for (const w of await navigator.serviceWorker?.getRegistrations?.() || []) await w.unregister();
    await new Promise(ok => { const d = indexedDB.deleteDatabase('nested-spreadsheet'); d.onsuccess = d.onerror = ok; setTimeout(ok, 3000); }); location.href = 'login';
  }
  return { logOut, use: async n => n === 'db' ? db : n === 'user' ? { id: async () => 'home-server' } : null };
})();
