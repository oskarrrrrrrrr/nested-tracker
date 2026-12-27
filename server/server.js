/* The server. It does five things and needs no packages beyond Node:
     1. serves the app in public/
     2. keeps every sheet and text file as its own document in data/store, and tells open devices about changes
     3. mirrors the whole spreadsheet as readable .csv and .md files in data/sheets
     4. writes one backup a day to data/backups and keeps the last 30
     5. asks for a password (auth.js), and shows no data at all until one has been set
   Set or change the password with:  node server.js set-password */
const http = require('http'), fs = require('fs'), fsp = fs.promises, path = require('path');
const PUBLIC = path.join(__dirname, 'public'), DATA = process.env.DATA_DIR || path.join(__dirname, 'data'), PORT = +process.env.PORT || 3000, KEEP = 30;
const E = require('./public/engine.js'), Folder = require('./public/folder.js'), Sync = require('./public/sync.js');
const auth = require('./auth.js')(DATA); if (process.argv[2] === 'set-password') return void auth.ask();
const STORE = path.join(DATA, 'store'), SHEETS = path.join(DATA, 'sheets'), BACKUPS = path.join(DATA, 'backups');
for (const d of [STORE, SHEETS, BACKUPS]) fs.mkdirSync(d, { recursive: true });
const log = (...a) => console.log(new Date().toISOString(), ...a);

/* ---------- documents: "p3/s:abc" -> { ver, rev, n, text } ---------- */
const docs = new Map(), NAME = /^p(\d|1[0-5])\/[\w:~-]{1,190}$/;
const fileOf = id => path.join(STORE, ...id.split('/').map(encodeURIComponent)) + '.json';
for (const shard of fs.readdirSync(STORE)) { const dir = path.join(STORE, shard); if (!fs.statSync(dir).isDirectory()) continue; for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('.json')) continue; const full = path.join(dir, f); try { docs.set(shard + '/' + decodeURIComponent(f.slice(0, -5)), JSON.parse(fs.readFileSync(full, 'utf8'))); } catch (e) { log('Setting aside an unreadable file:', full); fs.renameSync(full, full + '.damaged'); }
} }
/* Write to a temporary file, flush it to disk, then swap it in, so a power cut can't leave half a file */
async function writeSafe(file, text, mode) { await fsp.mkdir(path.dirname(file), { recursive: true }); const tmp = file + '.tmp', h = await fsp.open(tmp, 'w', mode); try { await h.writeFile(text); await h.sync(); } finally { await h.close(); } await fsp.rename(tmp, file); }
let line = Promise.resolve();                         // one write at a time, in order
const inLine = fn => { const p = line.then(fn); line = p.catch(() => {}); return p; };
const save = (id, doc) => inLine(async () => { if (doc) { await writeSafe(fileOf(id), JSON.stringify(doc)); docs.set(id, doc); } else { await fsp.rm(fileOf(id), { force: true }); docs.delete(id); } tell('change', { id, doc }); later(); });

/* ---------- live updates to open devices ---------- */
const open = new Set(), tell = (event, data) => { const s = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const r of open) r.write(s); };
setInterval(() => { for (const r of open) r.write(': still here\n\n'); }, 25000).unref();

/* ---------- the readable folder and backups ---------- */
let timer = 0; const later = () => { clearTimeout(timer); timer = setTimeout(() => mirror().catch(e => log('Could not update the folder:', e.message)), 1500); };
function workbook() {
  const parts = new Map(); for (const [id, d] of docs) { const k = id.split('/')[1]; if (k.includes('~')) continue; let t = d.text; for (let i = 1; i < d.n; i++) { const c = docs.get(id + '~' + i); if (!c || c.rev !== d.rev) return null; t += c.text; } parts.set(k, t); }
  if (!parts.has('meta')) return null; const j = Sync.join(parts); return j.missing.length ? null : E.upgrade(j.book);   // null: a device is still part-way through sending
}
const MANIFEST = path.join(DATA, 'sheets-list.json'); let listed = []; try { listed = JSON.parse(fs.readFileSync(MANIFEST, 'utf8')); } catch (e) {}
let mirroring = Promise.resolve(); const mirror = () => (mirroring = mirroring.catch(() => {}).then(async () => {
  const book = workbook(); if (!book) return; const files = Folder.toFiles(book), now = [...files.keys()]; files.set('README.md', files.get('README.md') + '\nThis folder is written by the server after each change, so edits made here are overwritten.\nTo change something this way, copy the folder, edit the copy, then open that copy in the app.\n');
  await writeSafe(MANIFEST, JSON.stringify([...new Set([...listed, ...now])]));
  for (const [p, text] of files) { const f = path.join(SHEETS, p); if (await fsp.readFile(f, 'utf8').catch(() => null) !== text) await writeSafe(f, text, 0o444); }
  for (const p of listed) if (!files.has(p)) { const f = path.join(SHEETS, p); if (!f.startsWith(SHEETS + path.sep)) continue; await fsp.rm(f, { force: true }); for (let d = path.dirname(f); d !== SHEETS; d = path.dirname(d)) try { await fsp.rmdir(d); } catch (e) { break; } }
  listed = now; await writeSafe(MANIFEST, JSON.stringify(now));
}));
async function backup() {
  const f = path.join(BACKUPS, E.todayIso() + '.json'), book = workbook(); if (!book || fs.existsSync(f)) return; await writeSafe(f, JSON.stringify(book)); log('Backup written:', path.basename(f));
  const old = (await fsp.readdir(BACKUPS)).filter(x => /^\d{4}-\d\d-\d\d\.json$/.test(x)).sort().slice(0, -KEEP); for (const x of old) await fsp.rm(path.join(BACKUPS, x));
}
const daily = () => backup().then(mirror).catch(e => log('Backup problem:', e.message)); setInterval(daily, 3600e3).unref();

/* ---------- web server ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const HEAD = '<link rel="manifest" href="app.webmanifest"><link rel="icon" href="icon.png"><link rel="apple-touch-icon" href="icon.png"><meta name="theme-color" content="#000000"><script src="server-db.js"></script></head>';
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
const send = (res, code, body, type = 'application/json', more = {}) => { res.writeHead(code, { 'content-security-policy': CSP, 'x-robots-tag': 'noindex', ...more, 'content-type': type, 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' }); res.end(body); };
auth.ended(gone => { for (const r of open) if (gone(r.session)) r.end(); });   // logging out also closes that device's live updates
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x').pathname;
    if (url === '/api/health') return send(res, 200, '{"ok":true}');
    if (url === '/login') return auth.login(req, res, send);
    const session = auth.check(req), page = url === '/' || url === '/index.html';
    if (url === '/logout' && req.method === 'POST' && req.headers['x-nested-sheets'] === '1') { auth.end(session); return send(res, 200, '{}', undefined, { 'set-cookie': auth.cookie('', 0) }); }
    if (!session && page) return send(res, 302, '', 'text/plain', { location: '/login' });
    if (!session && url.startsWith('/api/')) return send(res, 401, '{}');
    if (url === '/api/events' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); await line;
      res.write(`event: state\ndata: ${JSON.stringify([...docs])}\n\n`); res.session = session; open.add(res); req.on('close', () => open.delete(res)); return;
    }
    if (url === '/api/doc' && req.method === 'POST') {
      if (req.headers['x-nested-sheets'] !== '1') return send(res, 403, '{}');     // other websites can't send this header, so they can't write here
      const bits = []; let size = 0; for await (const b of req) { size += b.length; if (size > 2e6) { send(res, 413, '{}'); return req.destroy(); } bits.push(b); }
      let m; try { m = JSON.parse(Buffer.concat(bits)); } catch (e) { return send(res, 400, '{}'); } const { id, doc } = m || {};
      if (typeof id !== 'string' || !NAME.test(id) || !(doc === null || (doc && typeof doc.text === 'string' && typeof doc.rev === 'string'))) return send(res, 400, '{}');
      await save(id, doc && { ver: +doc.ver || 0, rev: doc.rev, n: +doc.n || 1, text: doc.text }); return send(res, 200, '{"ok":true}');
    }
    if (url === '/api/me') return send(res, 200, '{"ok":true}');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, '{}');
    const f = path.join(PUBLIC, path.normalize(decodeURIComponent(url === '/' ? '/index.html' : url))); if (!f.startsWith(PUBLIC + path.sep) || !TYPES[path.extname(f)]) return send(res, 404, 'Not found', 'text/plain');
    let body; try { body = await fsp.readFile(f); } catch (e) { return send(res, 404, 'Not found', 'text/plain'); } if (f.endsWith('index.html')) body = body.toString().replace('</head>', HEAD); send(res, 200, body, TYPES[path.extname(f)]);
  } catch (e) { log('Error:', e.message); if (!res.headersSent) send(res, 500, '{}'); else res.end(); }
});
server.listen(PORT, process.env.HOST || '0.0.0.0', () => log(`Nested spreadsheet on port ${PORT}, ${docs.size} documents${auth.ready() ? '' : '. NO PASSWORD SET: run set-password'}`)); server.maxConnections = 500; later(); setTimeout(daily, 5000);
const stop = () => { for (const r of open) r.end(); server.close(); line.then(() => mirroring).catch(() => {}).finally(() => process.exit(0)); }; process.on('SIGTERM', stop); process.on('SIGINT', stop);
