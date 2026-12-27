/* Sync: keeps one online copy of the workbook in step across devices.

   The workbook is cut into parts: one for each sheet, one for each text file, and "meta" (the list of tabs and files).
   Each part is stored online as its own document, so editing a workout only sends that workout.
   Three versions of each part are compared: the one here, the one online, and base (what both last agreed on).
     only one side changed  -> that side wins
     both sides changed     -> merged row by row and cell by cell; a cell changed on both keeps this device's value */
const Sync = (() => {
  const { text, eq, pick, fields, list, mergeCols, mergeRows } = (typeof Engine !== 'undefined' ? Engine : require('./engine.js')).three;
  const isSheet = v => !!(v && v.s);

  /* ---------- workbook <-> parts ---------- */
  function split(book) {
    const out = new Map(), go = s => { out.set('s:' + s.id, text({ ...s, rows: s.rows.map(r => ({ id: r.id, ...(r.o ? { o: r.o } : {}), cells: Object.fromEntries(Object.entries(r.cells).map(([k, v]) => { if (!isSheet(v)) return [k, v]; go(v.s); return [k, { ...v, s: v.s.id }]; })) })) })); return s.id; };
    const tabs = book.tabs.map(t => ({ id: t.id, name: t.name, sheet: go(t.sheet) })); for (const f of book.files || []) out.set('f:' + f.id, text(f));
    out.set('meta', text({ v: book.v, tabs, files: (book.files || []).map(f => f.id), streaks: book.streaks || [] })); return out;
  }
  function join(parts) {
    const missing = [], used = new Set(['meta']), m = JSON.parse(parts.get('meta'));
    const get = id => { const t = parts.get(id); if (t === undefined) { missing.push(id); return null; } if (used.has(id)) return null; used.add(id); return JSON.parse(t); };
    const sheet = id => { const s = get('s:' + id); if (!s) return null; for (const r of s.rows) for (const k in r.cells) { const v = r.cells[k]; if (isSheet(v)) { const c = sheet(v.s); if (c) v.s = c; else if (v.t) r.cells[k] = v.t; else delete r.cells[k]; } } return s; };
    const book = { v: m.v, tabs: m.tabs.map(t => ({ id: t.id, name: t.name, sheet: sheet(t.sheet) || { id: t.sheet, cols: [], rows: [] } })), files: m.files.map(id => get('f:' + id)).filter(Boolean), ...(m.streaks ? { streaks: m.streaks } : {}) };
    return { book, missing, used };
  }

  /* ---------- three-way merge ---------- */
  /* A cell cleared on one side only must stay cleared, so absent counts as a value */
  function merge(id, bt, lt, rt, uid) {
    const b = bt && JSON.parse(bt), l = JSON.parse(lt), r = JSON.parse(rt);
    if (id === 'meta') return { text: text({ v: Math.max(l.v, r.v), tabs: fields(b, l, r).tabs, files: list(b?.files, l.files, r.files), streaks: list(b?.streaks, l.streaks, r.streaks, (z, x, y) => fields(z, x, y)) }) };
    if (id[0] === 'f') { const o = fields(b, l, r); if (l.text !== r.text && l.text !== b?.text && r.text !== b?.text) return { text: text(o), extra: { id: uid(), name: r.name + ' (other device)', text: r.text } }; return { text: text(o) }; }
    return { text: text(fields(b, l, r, { cols: mergeCols, rows: mergeRows })) };
  }

  /* ---------- talking to the online store ---------- */
  const SHARDS = 16, CHUNK = 80000;                    // a document holds 256 KB at most, so long parts are cut up
  const shard = id => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return 'p' + h % SHARDS; };
  const wait = ms => new Promise(r => setTimeout(r, ms));

  /* o: { db, root, uid, base: Map, local(), apply(book), busy(), pristine(), meet(onlineBook), save(), say(text, bad) } */
  function connect(o) {
    const remote = new Map(), info = new Map(), mine = new Map(), past = new Set(), docs = Array.from({ length: SHARDS }, () => new Map()), ready = new Set();
    let base = o.base, dirty = false, running = false, timer = 0, stuck = 0, dead = false, tries = 0, met = null, firstDone; const first = new Promise(r => firstDone = r);
    const col = id => o.db.collection(`${o.root}/${shard(id)}`);
    const soon = (ms = 120) => { clearTimeout(timer); timer = setTimeout(run, ms); };
    const slow = setTimeout(() => { if (ready.size < SHARDS) { o.say('Saved on this device. Can’t reach the online copy yet', true); firstDone(false); } }, 10000);

    const retire = (id, rev) => { const old = info.get(id)?.rev; if (old && old !== rev) past.add(old); };
    function heard(i, snap) {
      if (snap.metadata.fromCache) return; const now = new Map(), D = docs[i];
      for (const d of snap.docs) { if (d.metadata.hasPendingWrites) { if (D.has(d.id)) now.set(d.id, D.get(d.id)); } else now.set(d.id, d.data()); }
      docs[i] = now; const ids = new Set([...now.keys(), ...D.keys()].map(k => k.split('~')[0]));
      for (const id of ids) {
        const h = now.get(id), m = mine.get(id);
        if (!h) { if (m && !m.seen) continue; remote.delete(id); info.delete(id); continue; }
        if (past.has(h.rev)) continue;                                               // an old echo of something already replaced
        let t = h.text; for (let k = 1; k < h.n; k++) { const c = now.get(id + '~' + k); if (!c || c.rev !== h.rev) { t = null; break; } t += c.text; } if (t === null) continue;   // still arriving
        if (m) { if (h.rev === m.rev) m.seen = true; else if (h.ver <= m.ver && base.get(id) === m.text) { if (m.before === undefined) base.delete(id); else base.set(id, m.before); mine.delete(id); } }   // written without seeing ours: merge
        retire(id, h.rev); remote.set(id, t); info.set(id, { ver: h.ver, rev: h.rev, n: h.n });
      }
      ready.add(i); if (ready.size === SHARDS) { clearTimeout(slow); tries = 0; soon(); }
    }
    function listen(i) {
      let un = null, over = false;
      un = o.db.collection(`${o.root}/p${i}`).onSnapshot(s => heard(i, s), e => { if (over || dead) return; over = true; ready.delete(i); if (e.code === 'revoked' || e.code === 'not_granted' || e.code === 'invalid_argument' || ++tries > 80) { dead = true; o.say('Saved on this device. The online copy is not available here', true); firstDone(false); return; } o.say('Saved on this device. Offline for now', true); setTimeout(() => listen(i), 15000); });
      return un;
    }
    for (let i = 0; i < SHARDS; i++) listen(i);

    async function run() {
      if (running) { dirty = true; return; } if (dead || ready.size < SHARDS) return; if (o.busy()) return soon(600);
      running = true; dirty = false; try { await pass(); } catch (e) { fail(e); } running = false; if (dirty) soon(50);
    }
    function fail(e) {
      const c = e && e.code; if (c === 'quota_exceeded') return o.say('Saved on this device. The online copy is full', true);
      if (c === 'invalid_argument' || c === 'revoked' || c === 'not_granted') { console.error('sync', e); return o.say('Saved on this device. This change could not be saved online', true); }
      if (!c) console.error('sync', e); o.say('Saved on this device. Offline for now', true); soon(3000 + Math.random() * 3000);
    }
    async function pass() {
      const online = remote.has('meta');
      if (!online) { base = new Map(); if (o.pristine()) { firstDone(true); return o.say('Showing example data'); } }
      if (online && !base.size) {                                                   // this device has never synced
        const j = join(remote); if (j.missing.length && !stuck) { stuck = 1; return soon(3000); }
        const here = split(o.local()), homeOf = m => JSON.parse(m.get('meta')).tabs[0].sheet;
        if (o.pristine()) { take(j.book); }
        else if (homeOf(here) !== homeOf(remote)) { if (met) return; met = o.meet(j.book); const b = await met; met = null; if (!b) return; take(b); dirty = true; return; }
      }
      const R = new Map(remote), L = split(o.local()), out = new Map(), extras = []; let waitFor = false;
      for (const id of new Set([...L.keys(), ...R.keys()])) {
        const l = L.get(id), r = R.get(id), b = base.get(id); let v;
        if (l === r || r === b || !online) v = l; else if (l === b) v = r; else if (l === undefined) v = r; else if (r === undefined) v = l; else { const m = merge(id, b, l, r, o.uid); v = m.text; if (m.extra) extras.push(m.extra); }
        if (v !== undefined) out.set(id, v);
      }
      let j = join(out); for (let n = 0; j.missing.length && n < 50; n++) { for (const id of j.missing) { const v = L.get(id) ?? R.get(id) ?? base.get(id); if (v !== undefined) out.set(id, v); else waitFor = true; } if (waitFor) break; j = join(out); }
      if (waitFor && stuck < 3) { stuck++; return soon(2000); } stuck = 0;            // a sheet is still on its way
      for (const f of extras) { if (j.book.files.some(x => x.text === f.text)) continue; let k = 2; const nm = f.name; while (j.book.files.some(x => x.name.toLowerCase() === f.name.toLowerCase())) f.name = nm + ' ' + k++; j.book.files.push(f); }
      const next = split(j.book), old = base; let same = next.size === L.size; if (same) for (const [k, v] of next) if (L.get(k) !== v) { same = false; break; }
      base = new Map(R); if (!same) o.apply(j.book); o.save(base); firstDone(true);
      const now = same ? L : split(o.local()), up = [...now].filter(([id, v]) => R.get(id) !== v).sort((a, b) => (a[0] === 'meta') - (b[0] === 'meta') || (b[0][0] === 'f') - (a[0][0] === 'f')), gone = [...R.keys()].filter(id => !now.has(id) && old.has(id));
      if (up.length || gone.length) {
        o.say('Syncing…'); const order = up.reverse(), meta = order.filter(x => x[0] === 'meta'), rest = order.filter(x => x[0] !== 'meta').reverse();   // nested sheets go before the sheets that point at them
        for (const [id, t] of [...rest, ...meta]) await put(id, t, R.get(id)); for (const id of gone) await drop(id);
      }
      if (!dirty) o.say('Synced');
    }
    function take(b) { base = new Map(remote); o.apply(b); o.save(base); }
    async function send(fn) { for (let k = 0; ; k++) try { return await fn(); } catch (e) { if (k > (e.code === 'unavailable' ? 0 : 5) || !['resource_exhausted', 'unavailable'].includes(e.code)) throw e; await wait(500 * 2 ** k + Math.random() * 400); } }
    async function put(id, t, before) {
      const was = info.get(id), ver = (was?.ver || 0) + 1, rev = o.uid(), n = Math.max(1, Math.ceil(t.length / CHUNK)), c = col(id), cut = k => t.slice(k * CHUNK, (k + 1) * CHUNK);
      mine.set(id, { ver, rev, before, text: t, seen: false });
      for (let k = 1; k < n; k++) await send(() => c.doc(id + '~' + k).set({ rev, text: cut(k) })); await send(() => c.doc(id).set({ ver, rev, n, text: cut(0) }));
      for (let k = n; k < (was?.n || 1); k++) await send(() => c.doc(id + '~' + k).delete());
      if (mine.get(id)?.rev === rev && (info.get(id)?.rev === was?.rev || info.get(id)?.rev === rev)) { retire(id, rev); remote.set(id, t); info.set(id, { ver, rev, n }); base.set(id, t); o.save(base); } else dirty = true;
    }
    async function drop(id) { const n = info.get(id)?.n || 1; mine.delete(id); await send(() => col(id).doc(id).delete()); for (let k = 1; k < n; k++) await send(() => col(id).doc(id + '~' + k).delete()); remote.delete(id); info.delete(id); base.delete(id); o.save(base); }
    addEventListener('online', () => soon(200));
    return { changed() { if (dead) return; soon(700); }, first, stop() { dead = true; } };
  }
  return { split, join, merge, connect, text };
})();
if (typeof module !== 'undefined') module.exports = Sync;
