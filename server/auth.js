/* Login: one password, kept only as a scrypt hash in data/auth.json.
   Each device that logs in gets a random key in a cookie; data/sessions.json holds only a hash of that key.
   Setting a new password logs every device out. */
const fs = require('fs'), path = require('path'), crypto = require('crypto'), readline = require('readline');
const DAYS = 180, COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
module.exports = DATA => {
  const AUTH = path.join(DATA, 'auth.json'), SESS = path.join(DATA, 'sessions.json');
  const read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } }, write = (f, v) => { fs.writeFileSync(f + '.tmp', JSON.stringify(v), { mode: 0o600 }); fs.renameSync(f + '.tmp', f); };
  const sha = t => crypto.createHash('sha256').update(t).digest('hex'), scrypt = (pw, salt) => new Promise((ok, no) => crypto.scrypt(pw.normalize('NFC'), salt, 32, COST, (e, k) => e ? no(e) : ok(k)));
  let auth = read(AUTH), sessions = new Map(Object.entries(read(SESS) || {})), onEnd = () => {};
  const keep = () => write(SESS, Object.fromEntries(sessions));
  /* set-password runs as a separate command, so watch for its change */
  const watch = () => fs.watchFile(AUTH, { interval: 1500 }, () => { const now = read(AUTH); if (now?.hash === auth?.hash) return; auth = now; sessions.clear(); keep(); onEnd(() => true); });

  const cookie = (v, age) => `sheets=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
  function check(req) {
    const m = /(?:^|;\s*)sheets=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || ''); if (!m || !auth) return null; const id = sha(m[1]), s = sessions.get(id); if (!s) return null;
    if (s.until < Date.now()) { end(id); return null; } return id;
  }
  function end(id) { if (id && sessions.delete(id)) { keep(); onEnd(x => x === id); } }

  /* Wrong guesses: 5 per address, then a wait that doubles up to an hour. Across all addresses: 2000 an hour. */
  const tries = new Map(); let all = { n: 0, from: Date.now() }, checking = 0;
  const who = req => String(req.headers['x-forwarded-for'] || req.socket.remoteAddress).split(',').pop().trim().slice(0, 60);
  function waitFor(ip) { if (Date.now() - all.from > 3600e3) all = { n: 0, from: Date.now() }; if (all.n >= 2000) return all.from + 3600e3 - Date.now(); return Math.max(0, (tries.get(ip)?.until || 0) - Date.now()); }
  function wrong(ip) { all.n++; const t = tries.get(ip) || { n: 0 }; t.n++; t.at = Date.now(); if (t.n >= 5) t.until = Date.now() + Math.min(3600e3, 30e3 * 2 ** (t.n - 5)); tries.set(ip, t); if (tries.size > 5000) for (const [k, v] of tries) if (Date.now() - v.at > 3600e3 || tries.size > 9000) tries.delete(k); }

  const PAGE = note => `<!DOCTYPE html><html lang="en" style="color-scheme:dark"><head><meta charset="utf-8"><title>Log in</title><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="/icon.png"><link rel="stylesheet" href="/login.css"></head><body><main>${note}</main></body></html>`;
  const form = msg => PAGE(`<form method="post" action="/login"><h1>Nested spreadsheet</h1><input type="text" name="username" value="sheets" autocomplete="username" hidden><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus maxlength="200">${msg ? `<p role="alert">${msg}</p>` : ''}<button>Log in</button></form>`);
  async function login(req, res, send) {
    const html = (code, body, more) => send(res, code, body, 'text/html; charset=utf-8', more);
    if (!auth) return html(503, PAGE('<h1>Set a password first</h1><p>On the server, in the nested-sheets-server folder, run:</p><pre>sudo docker compose exec sheets node server.js set-password</pre><p>Then reload this page.</p>'));
    if (req.method === 'GET') return check(req) ? send(res, 302, '', 'text/plain', { location: '/' }) : html(200, form());
    if (req.method !== 'POST' || ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return send(res, 403, '{}');
    const ip = who(req), ms = waitFor(ip); if (ms > 0) return html(429, form(`Too many wrong passwords. Try again in ${ms > 90e3 ? Math.ceil(ms / 60e3) + ' minutes' : Math.ceil(ms / 1e3) + ' seconds'}.`), { 'retry-after': String(Math.ceil(ms / 1e3)) });
    if (checking >= 4) return html(503, form('The server is busy. Try again in a moment.'));
    checking++; let ok = false;
    try { let t = ''; for await (const b of req) { t += b; if (t.length > 4000) { send(res, 413, '{}'); return req.destroy(); } } const now = auth, k = await scrypt(new URLSearchParams(t).get('password') || '', Buffer.from(now.salt, 'hex')); ok = now === auth && crypto.timingSafeEqual(k, Buffer.from(now.hash, 'hex')); } finally { checking--; }
    if (!ok) { wrong(ip); console.log(new Date().toISOString(), 'Wrong password from', ip.replace(/[^\w.:]/g, '')); return html(401, form('That password is not right.')); }
    tries.delete(ip); const key = crypto.randomBytes(32).toString('base64url'); for (const [k, v] of sessions) if (v.until < Date.now()) sessions.delete(k); sessions.set(sha(key), { until: Date.now() + DAYS * 864e5 }); keep(); send(res, 303, '', 'text/plain', { location: '/', 'set-cookie': cookie(key, DAYS * 86400) });
  }

  async function set(pw) { const salt = crypto.randomBytes(16); write(AUTH, { salt: salt.toString('hex'), hash: (await scrypt(pw, salt)).toString('hex') }); write(SESS, {}); }
  async function ask() {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY }), lines = rl[Symbol.asyncIterator](); let quiet = false; const out = rl._writeToOutput; if (process.stdin.isTTY) rl._writeToOutput = s => { if (!quiet) out.call(rl, s); };
    const get = async q => { process.stdout.write(q); quiet = true; const r = await lines.next(); quiet = false; process.stdout.write('\n'); return r.value || ''; };
    const a = await get('New password (at least 12 characters, nothing shows as you type): '); let code = 1;
    if (a.length < 12) console.log('That is too short. A few random words work well.'); else if (a.length > 200) console.log('That is too long.'); else if (await get('Type it again: ') !== a) console.log('Those did not match. Nothing was changed.'); else { fs.mkdirSync(DATA, { recursive: true }); await set(a); console.log('Password set. Every device will need to log in with it.'); code = 0; }
    rl.close(); process.exit(code);
  }
  if (process.argv[2] !== 'set-password') watch();
  return { check, end, login, cookie, ask, ready: () => !!auth, ended: fn => { onEnd = fn; } };
};
