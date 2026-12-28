/* The page: drawing the grid, editing, dialogs, saving. The maths and data rules live in engine.js. */
{
const E = Engine, $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const touch = matchMedia('(pointer:coarse)').matches, EXTRA = 200;   // EXTRA: empty rows after the data
let S = {}, FS = 16, ROW = 40, HEAD = 0, GHOST = 100, SCALE = 1;               // filled in from the Settings sheet
let book = null, calc, saved = '', undo = [], redo = [];
let st = { tab: '', path: [] };                       // where we are: path = [{ row, col }] ids, one per level
let sel = { r: 0, c: 0, r2: 0, c2: 0 };               // r,c is the active cell; r2,c2 the other corner
let ctx, stored = 0, vis = [], edit = null, clip = null, q = null, qOpen = false;

/* ---------- where we are ---------- */
/* The Text files sheet is made fresh from the files each time, so it is never stored */
let fileTab = null;
function listFiles() {
  const c = (id, name, w) => ({ id, name, type: 'any', w }), count = new Map(); E.walk(book, (s, tpl) => { for (const r of s.rows) for (const k of E.colsOf(s, tpl)) { const f = r.cells[k.id]?.f; if (f) count.set(f, (count.get(f) || 0) + 1); } });
  fileTab = { id: 'files', name: 'Text files', sheet: { id: 'files-sheet', cols: [c('f', 'file', 260), c('n', 'words', 90), c('u', 'used in', 130), c('t', 'starts with', 340)], rows: book.files.slice().sort((a, b) => a.name.localeCompare(b.name)).map(f => ({ id: 'file-' + f.id, cells: { f: { f: f.id, t: f.name + '.md' }, n: f.text.split(/\s+/).filter(x => /\w/.test(x)).length, u: (count.get(f.id) || 0) + (count.get(f.id) === 1 ? ' cell' : ' cells'), t: "'" + (f.text.split('\n').find(l => l.trim()) || '').replace(/^#+ /, '').slice(0, 80) } })) } };
}
/* So is the Streaks page: one row for each tracked goal */
let streakTab = null;
const sheetAt = id => { let hit = null; const go = (c, path) => { if (hit) return; if (c.sheet.id === id) { hit = { c, path }; return; } for (const w of c.sheet.rows) for (const k of c.cols) { const x = calc.child(c, w, k); if (x) go(x, [...path, { row: w.id, col: k.id }]); } }; for (const t of book.tabs) if (!hit) { go(calc.ctx(t.sheet, null), []); if (hit) hit.tab = t; } return hit; };
const sheetName = f => { if (!f.path.length) return f.tab.name; const p = f.path.at(-1); return f.c.prow.cells[p.col].t || E.label(calc, f.c.parent, f.c.prow); };
function listStreaks() {
  const c = (id, name, w) => ({ id, name, type: 'any', w }), rows = [];
  for (const g of book.streaks) { const f = sheetAt(g.sheet); if (!f) continue; const x = streakOf(f.c, g); rows.push({ id: 'streak-' + g.id, cells: { h: "'" + (g.name || `${sheetName(f)}: ${habitName(f.c, g)}`), g: "'" + goalText(g), ...(x ? { s: `'${x.now} ${unit(x.per, x.now)}`, b: `'${x.best} ${unit(x.per, x.best)}`, p: `'${E.show(x.count)}/${E.show(x.times)}${x.planned ? ` (+${E.show(x.planned)} planned)` : ''}`, m: `'${Math.round(x.rate * 100)}%` } : { s: "'column missing" }) } }); }
  streakTab = { id: 'streaks', name: 'Streaks', sheet: { id: 'streaks-page', cols: [c('h', 'habit', 230), c('g', 'goal', 170), c('s', 'streak', 110), c('b', 'best', 110), c('p', 'this period', 190), c('m', 'goals met', 110)], rows } };
}
const goalAt = r => { const id = rowAt(r)?.id; return locked() === 'streaks' && id ? book.streaks.find(g => 'streak-' + g.id === id) : null; };
const tab = () => st.tab === 'files' ? fileTab : st.tab === 'streaks' ? streakTab : book.tabs.find(t => t.id === st.tab) || book.tabs[0];
/* Protected sheets: 'settings' and 'shortcuts' (only the value column changes) and 'files' (only names change) */
const locked = () => ['settings', 'shortcuts', 'files', 'streaks'].includes(tab().id) && tab().id;
const spec = i => (locked() === 'settings' ? E.SETTINGS : locked() === 'shortcuts' ? E.KEYS : [])[i];
const canEdit = (r, c) => locked() === 'files' ? c === 0 : locked() === 'streaks' ? c === 0 && !!goalAt(r) : c === 1 && !!spec(rowIx(r)) && spec(rowIx(r))[2] !== 'link';
/* Cells on Home (and in Settings) that say the name of one of the app's own pages open it */
const places = () => [...book.tabs.slice(1), fileTab, streakTab, { id: 'help', name: 'Help.md' }];
const link = v => typeof v === 'string' && !st.path.length && (tab() === book.tabs[0] || locked() === 'settings') ? places().find(t => E.same(t.name, v)) : null;
let trail = [];                                       // where to go back to after jumping somewhere else
const here = () => ({ tab: st.tab, path: st.path.slice(), file: st.file, sel: { ...sel } });
const jumpTo = go => { const from = here(); go(); trail.push({ from, at: spot() }); if (trail.length > 50) trail.shift(); };
const spot = () => JSON.stringify([tab().id, st.path, st.file || null]);
const openTab = t => jumpTo(() => { if (t.id === 'help') return openFile('help', true); goTo([], t.id === 'settings' || t.id === 'shortcuts' ? { r: 0, c: 1, r2: 0, c2: 1 } : null, t); });
function goBack() {
  if (qOpen) return openQuery(); const last = trail.at(-1);
  if (last && last.at === spot()) { trail.pop(); const f = last.from, t = f.tab === 'files' ? fileTab : f.tab === 'streaks' ? streakTab : book.tabs.find(x => x.id === f.tab) || book.tabs[0]; goTo(f.path, f.sel, t); if (f.file) openFile(f.file); else after(); return; }
  trail = []; goUp();
}
const refuse = () => toast(locked() === 'files' ? 'Only the file names can change here. Open a file to edit it.' : locked() === 'streaks' ? 'Streaks work themselves out. Press Enter on a habit to change its goal.' : `${tab().name} is protected. Only the ${ctx.cols[1].name} column can change.`);
const phone = () => innerWidth <= 640;
let fit = null, pen = null;                           // fit: column id -> width, when columns are sized to their contents
/* Size columns to what is in them, so a phone shows as many as it can */
function fitColumns(again) {
  fit = null; if (!(S.fit_columns === 'on' || S.fit_columns === true || (S.fit_columns === 'phone' && phone()))) return;
  pen ||= document.createElement('canvas').getContext('2d'); const fam = getComputedStyle(document.documentElement).getPropertyValue('--font') || 'monospace', fs = FS, pad = phone() ? 17 : 24, cap = phone() ? Math.max(120, innerWidth * .46) : 420;
  const size = (t, font) => { pen.font = font; return pen.measureText(t).width; }; fit = new Map();
  for (const c of ctx.cols) {
    let w = 0; if (!c.auto && S.column_names) for (const x of phone() ? c.name.split(/\s+/) : [c.name]) w = Math.max(w, size(x, `600 ${phone() ? 13 : fs}px ${fam}`)); let long = '';
    for (let i = 0; i < Math.min(vis.length, 300); i++) { const row = ctx.sheet.rows[vis[i]], v = calc.value(ctx, row, c), t = v && v.ctx ? v.t || (S.sheet_contents ? E.gist(calc, v.ctx) : '') : shown(v); if (t.length > long.length) long = t; }
    w = Math.max(w, size(long, `${fs}px ${fam}`)); fit.set(c.id, Math.ceil(Math.min(cap, Math.max(c.type === 'check' ? 40 : 52, w + pad))));
  }
  /* nearly fits on a phone: slightly smaller text gets every column on screen */
  const need = [...fit.values()].reduce((a, b) => a + b, HEAD), wide = $('grid').clientWidth || innerWidth; if (phone() && !again && FS > 12 && need > wide && (need - fit.size * pad) * 12 / FS + fit.size * pad <= wide + 2) { FS = 12; document.documentElement.style.setProperty('--fs', '12px'); return fitColumns(true); }
  if (phone() && ctx.cols.length === 1) fit.set(ctx.cols[0].id, Math.max(fit.get(ctx.cols[0].id), Math.round(innerWidth * .46)));
  /* use up spare room when everything fits */
  const all = [...fit.values()].reduce((a, b) => a + b, HEAD), room = $('grid').clientWidth - all; if (phone() && ctx.cols.length && room > 0 && room < 140) { const n = fit.size; for (const [k, w] of fit) fit.set(k, w + Math.floor(room / n)); }
}
/* Phones drop the year from dates in the current year */
const shown = v => { const t = E.show(v); return v instanceof E.Day && phone() && fit ? t.replace(' ' + new Date().getFullYear(), '').replace(/ 20(\d\d)$/, ' $1') : t; };
function applySettings() {
  S = E.readSettings(book); words = new Map(); for (const k of ['green', 'red', 'yellow']) for (const w of String(S[k + '_words']).split(',')) words.set(w.trim().toLowerCase(), ' ' + k);
  const small = phone(); FS = small ? Math.max(11, Math.round(S.font_size * .875)) : S.font_size; ROW = small ? Math.max(24, Math.round(S.cell_height * .95)) : S.cell_height; HEAD = S.cell_coords ? small ? 34 : 52 : 0; SCALE = S.cell_width / 130; GHOST = Math.round(115 * (small ? Math.min(SCALE, .8) : SCALE));
  const d = document.documentElement; d.style.colorScheme = S.theme === 'auto' ? '' : S.theme; d.style.setProperty('--row', ROW + 'px'); d.style.setProperty('--fs', FS + 'px'); d.style.setProperty('--top', S.cell_coords ? ROW + 'px' : '0px');
  d.style.setProperty('--font', S.font === 'sans' ? '"IBM Plex Sans",system-ui,sans-serif' : '"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace'); $('grid').classList.toggle('bare', !S.gridlines); d.dataset.hue = S.special_colour; d.classList.toggle('special', tab() !== book.tabs[0] || st.file === 'help');
}
function locate() {
  const t = tab(); st.tab = t.id; ctx = calc.ctx(t.sheet, null); const good = [];
  for (const p of st.path) {
    const row = ctx.sheet.rows.find(r => r.id === p.row), col = ctx.cols.find(c => c.id === p.col), ch = row && col && calc.child(ctx, row, col);
    if (!ch) break; ctx = ch; good.push(p);
  }
  st.path = good; vis = E.visible(calc, ctx); stored = ctx.sheet.rows.length;
}
const crumbCtx = depth => { let c = calc.ctx(tab().sheet, null); for (const p of st.path.slice(0, depth)) c = calc.child(c, c.sheet.rows.find(r => r.id === p.row), c.cols.find(k => k.id === p.col)); return c; };
const holder = () => { if (!st.path.length) return null; const p = st.path.at(-1), c = ctx.parent; return { ctx: c, row: ctx.prow, col: c.cols.find(k => k.id === p.col) }; };
const active = f => f.op === 'blank' || f.op === 'full' || f.v !== '';
const filtered = () => (ctx.sheet.view?.filters || []).some(active);
const rowCount = () => vis.length + EXTRA;
const rowIx = v => v < vis.length ? vis[v] : stored + v - vis.length;   // stored: the row count when last drawn, so it holds still while a change adds rows
/* Columns past the real ones are drawn as empty cells and only created when something is typed there */
const colAt = c => ctx.cols[c] || { id: ' ', name: E.colName(c), type: 'any', ghost: true };
const colCount = () => Math.max(26, ctx.cols.length + Math.max(6, Math.ceil(($('grid').clientWidth - HEAD - ctx.cols.reduce((a, c) => a + width(c), 0)) / GHOST) + 3));
const makeCols = c => { while (ctx.cols.length <= c) { const n = E.autoCol(ctx.cols); ctx.sheet.cols.push(n); if (ctx.cols !== ctx.sheet.cols) ctx.cols.push(n); } };
const named = () => S.column_names && ctx.cols.some(c => !c.auto), headRows = () => +S.cell_coords + +named();
const rowAt = v => ctx.sheet.rows[rowIx(v)];
const clampSel = () => { const R = Math.max(0, rowCount() - 1), C = colCount() - 1, f = (x, m) => Math.max(0, Math.min(x, m)); sel = { r: f(sel.r, R), c: f(sel.c, C), r2: f(sel.r2, R), c2: f(sel.c2, C) }; };
const box = () => ({ r0: Math.min(sel.r, sel.r2), r1: Math.max(sel.r, sel.r2), c0: Math.min(sel.c, sel.c2), c1: Math.max(sel.c, sel.c2) });
const fileNow = () => st.file === 'help' ? { id: 'help', name: 'Help', text: E.HELP(), fixed: true } : st.file && book.files.find(f => f.id === st.file);
const goTo = (path, s, to) => { stopEdit(true); leaveFile(); prune(path); if (to) st.tab = to.id; st.path = path; sel = s || { r: 0, c: 0, r2: 0, c2: 0 }; qOpen = false; redraw(); $('grid').scrollTo(0, 0); if (!s) latest(); reveal(); $('grid').focus({ preventScroll: true }); };
/* A long dated sheet opens at today's entry, or its last one, instead of months ago */
function latest() { if (locked() || st.file || !Series.daily(book, ctx)) return; let i = Series.todayRow(book, ctx); if (i < 0) i = Series.lastUsed(ctx); const v = vis.indexOf(i); if ((v + 2) * (S.cell_height || 40) > $('grid').clientHeight) { select(v, 0); after(); } }
/* A sheet left completely empty turns back into an ordinary cell with the same name */
function prune(next) {
  const p = st.path.at(-1), s = ctx?.sheet; if (!p || next.some(x => x.row === p.row && x.col === p.col) || s.rows.some(E.rowUsed) || s.cols.length || (s.use && holder()?.col.use !== s.use)) return;
  const cells = ctx.prow.cells, t = cells[p.col].t; change(() => { if (t) cells[p.col] = t; else delete cells[p.col]; });
}

/* ---------- changing and saving ---------- */
function change(fn) {
  const active = ctx && rowAt(sel.r)?.id;
  const had = E.templates(book), old = book, was = new Map([...had].map(([k, v]) => [k, JSON.stringify(v)])); const out = fn(); if (book === old) { if (E.readSettings(book).template_updates === 'everything') E.propagate(book, was); const n = E.mend(book, had); if (n) setTimeout(() => undoToast(`Deleted the template. ${n} sheet${n > 1 ? 's' : ''} that used it kept ${n > 1 ? 'their' : 'its'} columns.`)); }
  const now = JSON.stringify(book);
  if (now !== saved) { undo.push(saved); let size = 0; for (let i = undo.length - 1; i >= 0; i--) if ((size += undo[i].length) > 4e7 || undo.length - i > 100) { undo.splice(0, i + 1); break; } redo = []; saved = now; store(); }
  redraw(active); return out;
}
function step(from, to) { leaveFile(true); if (!from.length) return; stopEdit(false); to.push(saved); saved = from.pop(); book = JSON.parse(saved); store(); redraw(); }
let db = null, timer = 0, chan = null, cloud = null, agreed = new Map(), who = null;   // agreed: what this device and the online copy last had in common
let status = '', trouble = false;
const say = (text, bad) => { status = text; trouble = !!bad; document.documentElement.dataset.saved = text; if (ctx) stats(box()); };
const openDb = () => new Promise((ok, no) => { const r = indexedDB.open('nested-spreadsheet', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error('blocked')); });
const dbGet = k => new Promise((ok, no) => { const r = db.transaction('kv').objectStore('kv').get(k); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const dbPut = (k, v) => new Promise((ok, no) => { const t = db.transaction('kv', 'readwrite'); const kv = t.objectStore('kv'); if (typeof k === 'string') kv.put(v, k); else for (const [a, b] of k) kv.put(b, a); t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
function store() { if (!db) cloud?.changed(); if (!cloud) say(db ? 'Saving…' : 'Not saved', !db); clearTimeout(timer); timer = setTimeout(flush, 150); }
async function flush() {
  clearTimeout(timer); timer = 0; if (!db) return; const text = saved; saving++;
  try { await dbPut([['book', text], ['agreed', { who, parts: [...agreed] }]]); onDisk = text; try { localStorage.removeItem('late'); } catch (e) {} if (text === saved && !cloud) say('Saved on this device'); cloud?.changed(); chan?.postMessage('saved'); }
  catch (e) { say('Not saved', true); toast('This browser could not save. Export a backup from the menu to keep your work.'); }
  saving--;
}
/* A page that is closing may not get to finish a save, so its last edits are also left in localStorage, which is written at once.
   was = the copy they were made on: if the database has moved on since, they were saved after all. */
let onDisk = '', saving = 0; const tag = t => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return t.length + '.' + h; };
function lateEdits(text) { try { const l = JSON.parse(localStorage.getItem('late')); localStorage.removeItem('late'); if (l && l.was === tag(text || '')) return l.text; } catch (e) {} return text; }
addEventListener('pagehide', () => { saveFile(); if (!timer && !saving) return; try { localStorage.setItem('late', JSON.stringify({ was: tag(onDisk), text: saved })); } catch (e) {} flush(); });
addEventListener('visibilitychange', () => { if (document.hidden) { saveFile(); if (timer) flush(); } });
let toastT;
function toast(text, act, fn) { const t = $('toast'); t.innerHTML = '<span></span>'; t.firstChild.textContent = text; if (act) { const b = document.createElement('button'); b.textContent = act; b.onclick = () => { t.hidden = true; fn(); }; t.append(b); } t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 6000); }
const undoToast = text => toast(text, 'Undo', () => step(undo, redo));

/* ---------- drawing ---------- */
function redraw(keepRow) {
  listFiles(); calc = new E.Calc(book); listStreaks(); locate(); applySettings(); keys = E.readKeys(book); fitColumns();
  if (keepRow) { const i = vis.findIndex(v => ctx.sheet.rows[v].id === keepRow); if (i >= 0 && i !== sel.r) { sel.r2 += i - sel.r; sel.r = i; } }
  clampSel(); crumbs(); head(); body(); paint();
  const file = fileNow(); if (!file) st.file = null; else drawFile(file); $('mdview').hidden = !file;
  $('sheetview').hidden = qOpen || !!file; $('queryview').hidden = !qOpen || !!file; if (qOpen && !file) drawQuery(); $('fxbar').hidden = !S.formula_bar;
  const h = holder(); $('sib').hidden = !h || !!file || (phone() && st.path.length === 1); $('again').hidden = !h || !!file; $('today').hidden = !!file || !!locked() || !Series.daily(book, ctx); drawStreak();
  if (h) { const s = siblings(); $('prev').disabled = s.i <= 0; $('next').disabled = s.i >= s.list.length - 1; }
  document.title = 'Nested spreadsheet'; tellPhone();
}
function crumbs() {
  let h = tab() !== book.tabs[0] ? '<button data-up="home">Home</button>' : '', c = calc.ctx(tab().sheet, null); const names = [tab().name];
  for (const p of st.path) { const row = c.sheet.rows.find(r => r.id === p.row), col = c.cols.find(k => k.id === p.col); names.push(row.cells[col.id].t || E.label(calc, c, row)); c = calc.child(c, row, col); }
  const file = fileNow(); if (file) names.push(file.name + '.md');
  names.forEach((n, i) => h += i === names.length - 1 ? `<h1>${esc(n)}</h1>` : `<button data-up="${i}">${esc(n)}</button>`);
  $('crumbs').innerHTML = h; $('crumbs').scrollLeft = 9999;
}
const width = c => fit?.get(c.id) || Math.round((c.w || (c.auto || c.ghost ? 115 : c.type === 'date' ? 160 : 130)) * (fit && phone() ? Math.min(SCALE, .8) : SCALE));
const filterOn = c => (ctx.sheet.view?.filters || []).some(f => f.col === c.id && active(f));
function head() {
  const v = ctx.sheet.view || {};
  const N = colCount(), L = Array.from({ length: N }, (_, i) => colAt(i)), two = named(), co = S.cell_coords;
  $('cg').innerHTML = (co ? `<col style="width:${HEAD}px">` : '') + L.map(c => `<col style="width:${width(c)}px">`).join('');
  $('gh').innerHTML = (co ? `<tr><th class="r corner" rowspan="${headRows()}"></th>` + L.map((c, i) => `<th data-l="${i}" title="Click again to name, sort or filter">${E.colName(i)}${!two && v.sort?.col === c.id ? (v.sort.dir > 0 ? ' ↑' : ' ↓') : ''}<i class="rz" data-rz="${i}"></i></th>`).join('') + '</tr>' : '')
    + (two ? '<tr class="names">' + L.map((c, i) => c.ghost || c.auto ? `<th data-h="${i}"></th>` : `<th data-h="${i}" class="${c.type === 'number' || c.type === 'formula' ? 'n' : ''}" title="${esc(c.name)}: sort, filter and settings"><span>${esc(c.name)}</span>${v.sort?.col === c.id ? (v.sort.dir > 0 ? ' ↑' : ' ↓') : ''}${filterOn(c) ? '<em>▼</em>' : ''}<i class="rz" data-rz="${i}"></i></th>`).join('') + '</tr>' : '');
}
/* Colour for keywords, from the green, red and yellow lists in Settings */
let words = new Map();
const word = v => (typeof v === 'string' || typeof v === 'boolean') && words.get(String(v).trim().toLowerCase()) || '';
function cellHtml(row, col, r, c) {
  const v = row ? calc.value(ctx, row, col) : null; let k = '', h = '';
  if (v && v.ctx) { k = 's'; h = esc(v.t || (S.sheet_contents ? E.gist(calc, v.ctx) : '')); }
  else if (col.type === 'check' && (typeof v === 'boolean' || (v === null && row && E.rowUsed(row)))) h = `<span class="tick ${v ? 'y' : ''}" role="img" aria-label="${v ? 'Yes' : 'No'}"></span>`;
  else { h = esc(shown(v)); if (typeof v === 'number') k = 'n'; else if (v instanceof E.Err) k = 'e red'; else if (row?.cells[col.id]?.f) k = 'f'; else if (link(v)) k = 's sys'; }
  k += word(v && v.ctx ? v.t : v);
  return `<td data-r="${r}" data-c="${c}" class="${k}"${k === 's' && !h ? ' aria-label="Unnamed sheet"' : ''}>${h}</td>`;
}
let win = [0, 0];
function body() {
  const g = $('grid'), total = rowCount(), a = Math.max(0, Math.floor(g.scrollTop / ROW) - 6), b = Math.min(total, a + Math.ceil((g.clientHeight || 700) / ROW) + 14); win = [a, b];
  let h = a ? `<tr class="sp"><td style="height:${a * ROW}px"></td></tr>` : '';
  const N = colCount(), L = Array.from({ length: N }, (_, i) => colAt(i));
  for (let r = a; r < b; r++) { const row = rowAt(r); h += '<tr>' + (S.cell_coords ? `<th class="r" data-row="${r}">${rowIx(r) + 1}</th>` : '') + L.map((c, i) => cellHtml(row, c, r, i)).join('') + '</tr>'; }
  if (b < total) h += `<tr class="sp"><td style="height:${(total - b) * ROW}px"></td></tr>`;
  $('gb').innerHTML = h;
}
const cellEl = (r, c) => $('gb').querySelector(`td[data-r="${r}"][data-c="${c}"]`);
function paint() {
  const b = box();
  for (const e of $('gb').querySelectorAll('.in,.at,.lit')) e.classList.remove('in', 'at', 'lit');
  for (const e of $('gh').querySelectorAll('[data-l]')) e.classList.toggle('lit', +e.dataset.l >= b.c0 && +e.dataset.l <= b.c1);
  if (b.r1 > b.r0 || b.c1 > b.c0) for (let r = Math.max(b.r0, win[0]); r <= Math.min(b.r1, win[1] - 1); r++) for (let c = b.c0; c <= b.c1; c++) cellEl(r, c)?.classList.add('in');
  for (let r = Math.max(b.r0, win[0]); r <= Math.min(b.r1, win[1] - 1); r++) $('gb').querySelector(`th[data-row="${r}"]`)?.classList.add('lit');
  const at = cellEl(sel.r, sel.c); at?.classList.add('at'); for (const e of $('gb').querySelectorAll('[data-hint]')) delete e.dataset.hint;
  const hint = sel.r === sel.r2 && sel.c === sel.c2 && hintFor(sel.r, sel.c); if (hint && at) at.dataset.hint = said(hint); handle(b);
  const row = rowAt(sel.r), col = colAt(sel.c), raw = row ? row.cells[col.id] : undefined, v = row && col ? calc.value(ctx, row, col) : null;
  $('addr').textContent = col && rowCount() ? E.colName(sel.c) + (rowIx(sel.r) + 1) : '';
  if (document.activeElement !== $('fx')) $('fx').value = raw === undefined && col?.type === 'formula' ? col.formula || '' : E.inputText(raw);
  $('fx').placeholder = E.isSheet(raw) ? `Unnamed sheet, ${E.used(v.ctx)} rows` : '';
  peek(v, raw); stats(b);
}
function peek(v, raw) {
  const p = $('peek'); let h = '';
  if (v && v.ctx) {
    if (!S.preview_pane && !goalAt(sel.r)) { p.hidden = true; return; }
    const c = v.ctx, rows = c.sheet.rows.filter(E.rowUsed);
    if (rows.length) h = `<table><thead><tr>${c.cols.map(k => `<th>${esc(k.name)}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, 8).map(r => '<tr>' + c.cols.map(k => { const x = calc.value(c, r, k); return `<td class="${typeof x === 'number' ? 'n' : ''}">${esc(E.show(x))}</td>`; }).join('') + '</tr>').join('')}</tbody></table>${rows.length > 8 ? `<p>and ${rows.length - 8} more</p>` : ''}`;
    else h = '<p>This sheet is empty. Open it to add rows.</p>';
  } else if (goalAt(sel.r)) { const g = goalAt(sel.r), f = sheetAt(g.sheet), x = f && streakOf(f.c, g); if (x) h = `<div class="habit">${numbers(x)}${calendar(x, true)}</div>${graphsHtml(g, f.c)}`; }
  else if (v instanceof E.Err) h = `<p><b>${esc(v.code)}</b> ${esc(v.why)}</p>`;
  else if (Array.isArray(v)) h = `<p>${esc(E.show(v))}</p>`;
  const same = p.dataset.h === h; p.dataset.h = h; if (!same) p.innerHTML = h; p.hidden = !h; if (p.dataset.row !== String(sel.r)) { p.dataset.row = sel.r; p.scrollTop = 0; } if (!same && p.querySelector('.cal')) p.querySelector('.cal').scrollLeft = 9999;
}
function stats(b) {
  let l = [], n = 0; if ((b.r1 - b.r0 + 1) * (b.c1 - b.c0 + 1) > 1) for (let r = b.r0; r <= Math.min(b.r1, vis.length - 1); r++) for (let c = b.c0; c <= Math.min(b.c1, ctx.cols.length - 1); c++) { const v = calc.value(ctx, rowAt(r), ctx.cols[c]); if (!E.isBlank(v)) n++; if (typeof v === 'number') l.push(v); }
  const s = l.reduce((a, x) => a + x, 0); const sums = l.length ? `Sum ${E.show(s)}, average ${E.show(s / l.length)}, count ${n}` : n ? `Count ${n}` : '', f = !st.file && filtered();
  $('stats').textContent = [trouble ? status : '', f ? `Showing ${vis.length} of ${ctx.sheet.rows.filter(E.rowUsed).length} rows` : '', sums].filter(Boolean).join('  ·  '); $('unfilter').hidden = !f;
}
function reveal() {
  const g = $('grid'), w = width(colAt(sel.c2)), y = sel.r2 * ROW, room = (headRows() + 1) * ROW; let x = HEAD; for (let i = 0; i < sel.c2; i++) x += width(colAt(i));
  if (y < g.scrollTop) g.scrollTop = y; else if (y + room > g.scrollTop + g.clientHeight) g.scrollTop = y + room - g.clientHeight;
  if (x - HEAD < g.scrollLeft) g.scrollLeft = x - HEAD; else if (x + w > g.scrollLeft + g.clientWidth) g.scrollLeft = Math.min(x - HEAD, x + w - g.clientWidth);
}
function select(r, c, extend) { if (extend) { sel.r2 = r; sel.c2 = c; } else sel = { r, c, r2: r, c2: c }; picked = -1; clampSel(); paint(); }
$('grid').addEventListener('scroll', () => { if (!ctx) return; const a = Math.max(0, Math.floor($('grid').scrollTop / ROW) - 6); if (Math.abs(a - win[0]) > 3 || (a === 0 && win[0])) { body(); paint(); } });
let seenW = innerWidth;
new ResizeObserver(() => { if (ctx && !edit) { if (seenW !== innerWidth) { seenW = innerWidth; return redraw(rowAt(sel.r)?.id); } head(); body(); paint(); } }).observe($('grid'));

/* ---------- patterns: suggestions, the fill handle, Today ---------- */
const place = () => { const h = holder(); return h ? h.row.cells[h.col.id].t || E.label(calc, h.ctx, h.row) : tab().name; };
/* Suggestions show from the first empty row under the data upwards, not all the way down the sheet */
function hintsFor(r, c) { if (!S.suggestions || locked() || qOpen) return []; const i = rowIx(r), col = ctx.cols[c]; if (!col || i > Series.lastUsed(ctx) + 1 || !E.isBlank(rowAt(r)?.cells[col.id])) return []; return Series.suggest(book, calc, ctx, i, col, place()); }
const hintFor = (r, c) => hintsFor(r, c)[0];
const said = t => t.k === 'date' ? shown(new E.Day(Date.parse(t.iso) / 864e5)) : t.k === 'number' ? E.show(t.n) : t.text + (t.k === 'file' && !/\.md$/i.test(t.text) ? '.md' : '');
/* The nearest filled cell above, so new files and sheets can start from it */
const prior = (i, col) => { for (let k = Math.min(i, ctx.sheet.rows.length) - 1; k >= 0; k--) { const v = ctx.sheet.rows[k].cells[col.id]; if (!E.isBlank(v)) return v; } };
function takeHint(r, c, t) { const col = ctx.cols[c]; change(() => put(r, c, Series.make(book, t, prior(rowIx(r), col), { files: S.new_files, use: col.use }))); }
function fillNext() { const b = box(); let n = 0; for (let r = b.r0; r <= b.r1; r++) for (let c = b.c0; c <= b.c1; c++) { const t = hintFor(r, c); if (t) { takeHint(r, c, t); n++; } } if (!n) toast('No pattern to carry on here. Fill in a couple of cells above first.'); }
function handle(b) {
  let h = $('fillh'); if (!h) { h = document.createElement('div'); h.id = 'fillh'; h.title = 'Drag to carry on a pattern'; $('grid').append(h); }
  const td = cellEl(b.r1, b.c1), any = td && !locked() && !edit && b.r0 < vis.length && ctx.cols.slice(b.c0, b.c1 + 1).some((c, i) => { for (let r = b.r0; r <= Math.min(b.r1, vis.length - 1); r++) if (!E.isBlank(rowAt(r).cells[c.id])) return true; }); h.hidden = !any; if (any) { h.style.left = td.offsetLeft + td.offsetWidth + 'px'; h.style.top = td.offsetTop + td.offsetHeight + 'px'; }
}
let filling = null;                                   // { b: the cells dragged from, to: where they will reach }
$('grid').addEventListener('pointerdown', e => {
  if (e.target.id !== 'fillh') return; e.preventDefault(); e.stopImmediatePropagation(); const b = box(), h = e.target; h.setPointerCapture(e.pointerId); filling = { b, to: null };
  const mark = () => { for (const x of $('gb').querySelectorAll('.fill')) x.classList.remove('fill'); const t = filling?.to; if (t) for (let r = Math.max(t.r0, win[0]); r <= Math.min(t.r1, win[1] - 1); r++) for (let c = t.c0; c <= t.c1; c++) cellEl(r, c)?.classList.add('fill'); };
  h.onpointermove = m => {
    const g = $('grid'), R = g.getBoundingClientRect(); if (m.clientY > R.bottom - 24) g.scrollTop += 14; else if (m.clientY < R.top + 24 + headRows() * ROW) g.scrollTop -= 14; if (m.clientX > R.right - 24) g.scrollLeft += 14; else if (m.clientX < R.left + 24) g.scrollLeft -= 14;
    h.style.pointerEvents = 'none'; const td = document.elementFromPoint(Math.max(R.left + 2, Math.min(m.clientX, R.right - 20)), Math.max(R.top + headRows() * ROW + 2, Math.min(m.clientY, R.bottom - 20)))?.closest?.('#gb td[data-r]'); h.style.pointerEvents = ''; if (!td) return;
    const r = +td.dataset.r, c = +td.dataset.c, down = r - b.r1, up = b.r0 - r, right = c - b.c1, left = b.c0 - c, most = Math.max(down, up, right, left); filling.to = most <= 0 ? null : most === down ? { ...b, r0: b.r1 + 1, r1: r, way: 'down' } : most === up ? { ...b, r0: r, r1: b.r0 - 1, way: 'up' } : most === right ? { ...b, c0: b.c1 + 1, c1: c, way: 'right' } : { ...b, c0: c, c1: b.c0 - 1, way: 'left' }; mark();
  };
  h.onpointerup = m => { h.onpointermove = h.onpointerup = h.onpointercancel = null; const f = filling; mark(filling = null); if (f?.to) return fill(f.b, f.to, m.ctrlKey || m.metaKey); if (m.timeStamp - (h.last || -1e4) < 450) { h.last = 0; fillBeside(b); } else h.last = m.timeStamp; }; h.onpointercancel = () => { h.onpointermove = h.onpointerup = h.onpointercancel = null; mark(filling = null); };
}, true);
/* Double-click: go down as far as the column beside it does */
function fillBeside(b) { const end = c => { const col = ctx.cols[c]; let r = b.r1; if (!col) return r; while (r + 1 < vis.length && !E.isBlank(rowAt(r + 1).cells[col.id])) r++; return r; }, to = Math.max(end(b.c0 - 1), end(b.c1 + 1)); if (to > b.r1) fill(b, { ...b, r0: b.r1 + 1, r1: to, way: 'down' }); }
function fill(b, to, copy) {
  const down = to.way === 'down' || to.way === 'up', back = to.way === 'up' || to.way === 'left'; let made = 0, series = false; const files = book.files.length;
  change(() => {
    for (let x = down ? b.c0 : b.r0; x <= (down ? b.c1 : b.r1); x++) {                    // one lane at a time
      const src = []; for (let y = down ? b.r0 : b.c0; y <= (down ? b.r1 : b.c1); y++) { const r = down ? y : x, c = down ? x : y; src.push({ r, c, raw: rowAt(r)?.cells[colAt(c).id] }); } if (back) src.reverse();
      const go = copy ? null : Series.from(src.map(s => Series.token(book, s.raw))), n = down ? to.r1 - to.r0 + 1 : to.c1 - to.c0 + 1; if (go) series = true;
      for (let i = 0; i < n; i++) {
        const from = src[i % src.length], at = down ? (back ? to.r1 - i : to.r0 + i) : (back ? to.c1 - i : to.c0 + i), r = down ? at : x, c = down ? x : at; made++;
        put(r, c, go ? Series.make(book, go(i + 1), from.raw, { files: S.new_files, copy: true }) : shifted(from.raw, rowIx(r) - rowIx(from.r), c - from.c));
      }
    }
  });
  sel = { r: Math.min(b.r0, to.r0), c: Math.min(b.c0, to.c0), r2: Math.max(b.r1, to.r1), c2: Math.max(b.c1, to.c1) }; paint(); $('grid').focus({ preventScroll: true });
  const extra = book.files.length - files; if (series) toast(`Carried on the pattern${extra ? ` and made ${extra} text file${extra > 1 ? 's' : ''}` : ''}.`, 'Copy instead', () => { step(undo, redo); fill(b, to, true); });
}
/* Today: go to today's entry, or start one */
function todayEntry() {
  if (locked() || st.file || qOpen) return; if (!Series.daily(book, ctx)) return toast('This sheet has no dates yet. Add one, and Today will carry on from it.');
  let i = Series.todayRow(book, ctx); const had = i >= 0; if (!had) i = addEntry(E.todayIso()); showRow(i); if (!had) undoToast('Started today\'s entry.');
}
function addEntry(iso) { let i; change(() => { const S0 = ctx.sheet; S0.rows.length = Series.lastUsed(ctx) + 1; const row = Series.entry(book, calc, ctx, iso, { files: S.new_files, name: place() }); S0.rows.push(row); i = S0.rows.length - 1; }); return i; }
/* Select a row at its text file or sheet, so Enter opens it; otherwise at the first gap to fill in */
function showRow(i) {
  const v = vis.indexOf(i); if (v < 0) return toast('That entry is hidden by the filter on this sheet.'); const row = ctx.sheet.rows[i], C = ctx.cols; let c = C.findIndex(k => row.cells[k.id]?.f || E.isSheet(row.cells[k.id])); if (c < 0) c = C.findIndex(k => k.type !== 'formula' && E.isBlank(row.cells[k.id])); select(v, Math.max(0, c)); after(); $('grid').focus({ preventScroll: true });
}

/* ---------- streaks ---------- */
const PERS = [['day', 'a day'], ['week', 'a week'], ['month', 'a month'], ['year', 'a year']], unit = (p, n) => (p === 'day' ? 'day' : typeof p === 'number' ? 'round' : p) + (n === 1 ? '' : 's');
const goalText = g => `${E.show(g.times)}${g.sum ? ' in total' : g.times === 1 ? ' time' : ' times'} ${PERS.find(p => p[0] === String(g.per))?.[1] || 'every ' + String(g.per).replace(/ ?days?$/, '') + ' days'}`;
const thisPer = p => p === 'day' ? 'Today' : typeof p === 'number' ? 'This round' : 'This ' + p;
const dateCols = c => c.cols.filter(k => k.type !== 'formula' && (k.type === 'date' || c.sheet.rows.some(w => Series.dateOf(Series.token(book, w.cells[k.id])))));
function streakOf(c, g) { const d = c.cols.find(k => k.id === g.date), h = g.col && c.cols.find(k => k.id === g.col); if (!d || (g.col && !h)) return null; const v = k => c.sheet.rows.map(w => calc.value(c, w, k)); try { return E.streak(book, v(d), h ? v(h) : null, g.times, g.per, g.sum); } catch (e) { if (e instanceof E.Err) return null; throw e; } }
/* A column's own name, or the heading typed above its first entry */
function colTitle(c, k) { if (!k) return ''; if (!k.auto) return k.name; const d = dateCols(c)[0]; for (const w of c.sheet.rows) { if (!E.rowUsed(w)) continue; const v = w.cells[k.id]; if (d && Series.dateOf(Series.token(book, w.cells[d.id]))) break; if (typeof v === 'string' && v[0] !== '=') return v; } return 'Column ' + E.colName(c.cols.indexOf(k)); }
const habitName = (c, g) => colTitle(c, c.cols.find(k => k.id === (g.col || g.date))) || 'habit';
/* The first tracked streak of this sheet, in the bottom strip */
function drawStreak() { const gs = !st.file && !qOpen && !locked() ? book.streaks.filter(g => g.sheet === ctx.sheet.id) : [], x = gs[0] && streakOf(ctx, gs[0]), b = $('streak'); b.hidden = !x; if (x) { b.innerHTML = `<b>${x.now}</b><em>${esc(unit(x.per, x.now))}</em><span>${E.show(x.count)}/${E.show(x.times)}</span>`; b.title = `${habitName(ctx, gs[0])}: ${goalText(gs[0])}${x.planned ? `, ${E.show(x.planned)} more planned` : ''}`; b.classList.toggle('met', x.reached); } $('crumbs').scrollLeft = 9999; }
const numbers = x => `<div class="nums"><div><b>${x.now}</b>${esc(unit(x.per, x.now))} in a row</div><div><b>${x.best}</b>best</div><div><b>${E.show(x.count)}/${E.show(x.times)}</b>${esc(thisPer(x.per).toLowerCase())}${x.planned ? `, ${E.show(x.planned)} planned` : ''}</div><div><b>${Math.round(x.rate * 100)}%</b>goals met</div></div>`;
/* from: a tracked goal, when opened from the Streaks page */
function streakDialog(from) {
  from = from?.sheet ? from : null; if (!from && (locked() || st.file || qOpen)) return; const home = from && sheetAt(from.sheet), c = home ? home.c : ctx, ds = dateCols(c); if (!ds.length) return toast('Streaks need dates. Add a date column, or names with dates in them, then try again.');
  const all = c.cols.filter(k => k !== ds[0] && (k.type === 'formula' || !dateCols({ ...c, cols: [k] }).length || k.type === 'sheet')), numeric = k => k && c.sheet.rows.some(w => typeof calc.value(c, w, k) === 'number'), said = from ? null : c.cols[sel.c];
  const mine = book.streaks.filter(g => g.sheet === c.sheet.id), start = from || mine.find(g => said && g.col === said.id) || mine[0], known = col => book.streaks.find(g => g.sheet === c.sheet.id && (g.col || '') === (col || ''));
  const g = start ? { ...start } : { date: ds[0].id, col: ([said, c.cols.find(k => k.type === 'check'), all.find(k => k.type !== 'formula')].find(k => k && all.includes(k)) || {}).id, times: 1, per: 'day' };
  const keep = () => { const t = known(g.col); if (t) change(() => { for (const k of ['date', 'times', 'per', 'sum']) if (g[k]) t[k] = g[k]; else delete t[k]; }); };
  const custom = () => !PERS.some(p => p[0] === String(g.per)), name = k => colTitle(c, k);
  dialog(`<h2>${from ? esc(from.name || sheetName(home) + ': ' + habitName(c, from)) : 'Streaks'}</h2><div class="goal">
    <label>What counts<select id="sc"><option value="">Any entry</option>${all.map(k => `<option value="${esc(k.id)}">${esc(name(k))}</option>`).join('')}</select></label>
    ${ds.length > 1 ? `<label>Dates from<select id="sd">${ds.map(k => `<option value="${esc(k.id)}">${esc(name(k))}</option>`).join('')}</select></label>` : ''}
    <fieldset><legend>Goal</legend><input id="sn" type="number" inputmode="decimal" min="0" step="any" aria-label="How many"><select id="sh" aria-label="How to count"><option value="">times</option><option value="sum">in total</option></select><select id="sp" aria-label="Period">${PERS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}<option value="x">every … days</option></select><input id="sx" type="number" inputmode="numeric" min="2" max="3650" aria-label="Days in each period"></fieldset></div>
    <div id="sr" aria-live="polite"></div>
    <div class="row"><button class="btn hot" value="track" id="st"></button>${from ? '<button class="btn" value="go">Open the sheet</button><button class="btn" value="graph">Add graph</button>' : `<button class="btn" value="page">All streaks</button><button class="btn" value="cell" id="sf">Put in the selected cell</button>`}<button class="btn" value="close">Close</button></div>`, act => {
    const visit = fn => { if (home) { jumpTo(() => goTo(home.path, null, home.tab)); } fn?.(); };
    if (act === 'track') { const t = known(g.col); if (!t && !(g.times > 0)) return toast('Set a goal above zero first.'), false; change(() => { if (t) book.streaks = book.streaks.filter(x => x !== t); else book.streaks.push({ id: E.uid(), sheet: c.sheet.id, date: g.date, ...(g.col ? { col: g.col } : {}), times: g.times, per: g.per, ...(g.sum ? { sum: true } : {}) }); }); if (from) { undoToast('Stopped tracking. Your entries are still there.'); return; } draw(); return false; }
    if (act === 'cell') { change(() => put(sel.r, sel.c, streakFormula('STREAK', g))); return void undoToast('Added the streak as a formula.'); }
    if (act === 'page') openTab(streakTab); if (act === 'go') visit(); if (act === 'graph') { graphDialog(from); return false; }
    if (/^d\d+$/.test(act || '')) { const t = E.nToIso(+act.slice(1)), i = c.sheet.rows.findLastIndex(w => Series.dateIn(book, c, w) === t); if (i >= 0) visit(() => showRow(i)); }
  });
  const fillIn = () => { $('sc').value = g.col || ''; if ($('sd')) $('sd').value = g.date; $('sn').value = g.times; $('sh').value = g.sum ? 'sum' : ''; $('sp').value = custom() ? 'x' : String(g.per); $('sx').value = custom() ? parseInt(g.per) || 10 : 10; };
  const draw = () => {
    const can = numeric(c.cols.find(x => x.id === g.col)), t = known(g.col); $('sh').hidden = !can; if (!can) delete g.sum; $('sx').hidden = $('sp').value !== 'x'; $('st').textContent = t ? 'Stop tracking' : 'Track'; $('st').title = 'Keeps this streak in the bottom strip and on the Streaks page';
    if ($('sf')) $('sf').disabled = rowAt(sel.r)?.cells[colAt(sel.c).id] !== undefined; const x = streakOf(c, g);
    $('sr').innerHTML = x ? numbers(x) + calendar(x) : '<p>Set a goal above zero to see your streak.</p>'; const h = dlg.querySelector('.cal'); if (h) h.scrollLeft = h.scrollWidth;
  };
  let seen = '';                                      // redraw only on a real change, so a click on the calendar isn't lost
  const read = () => {
    const col = $('sc').value || undefined; if (col !== g.col) { const t = known(col); if (t) { delete g.sum; delete g.col; Object.assign(g, t); fillIn(); } else g.col = col; }   // a tracked habit brings its own goal
    if ($('sd')) g.date = $('sd').value; g.times = Math.max(0, parseFloat($('sn').value) || 0); g.sum = $('sh').value === 'sum'; g.per = $('sp').value === 'x' ? Math.min(3650, Math.max(2, parseInt($('sx').value) || 10)) + ' days' : $('sp').value; const now = JSON.stringify(g); if (now !== seen) { seen = now; draw(); }
  };
  for (const id of ['sc', 'sd', 'sn', 'sh', 'sp', 'sx']) if ($(id)) { $(id).oninput = read; $(id).onchange = () => { const was = known(g.col); read(); if (g.times > 0 && known(g.col) === was) keep(); }; }
  dlg.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.dispatchEvent(new Event('change')); } }; fillIn(); seen = JSON.stringify(g); draw();
}
/* One square per day, a column per week. Darker means more; a dot is a skip day, a dashed square is planned, and a bar under a week means its goal was met. */
function calendar(x, still) {
  const wide = phone() ? 18 : 26, sunday = S.week_starts === 'sunday', off = n => (((n - (sunday ? 3 : 4)) % 7) + 7) % 7, ahead = x.plan.size && Math.max(...x.plan.keys()) > x.today + 6 - off(x.today) ? 1 : 0, start = x.today - off(x.today) - 7 * (wide - 1 - ahead); let most = 1; for (const d of x.days.values()) most = Math.max(most, d.a); const full = x.per === 'day' ? x.times : most;
  let h = '', months = '', was = ''; for (let w = 0; w < wide; w++) {
    let col = ''; for (let i = 0; i < 7; i++) {
      const n = start + w * 7 + i, d = x.days.get(n), p = x.plan.get(n), lv = d && d.a > 0 ? Math.max(1, Math.min(4, Math.ceil(d.a / full * 4))) : 0, t = `${E.show(new E.Day(n))}${p ? ': planned' : lv ? ': ' + E.show(+d.a.toPrecision(6)) : d?.skip ? ': skipped' : ''}`, cls = p ? 'plan' : n > x.today ? '' : `l${lv}${d?.skip && !lv ? ' sk' : ''}${n === x.today && !lv ? ' now' : ''}`;
      col += (d || p) && !still ? `<button value="d${n}" class="${cls}" title="${esc(t)}" aria-label="${esc(t)}"></button>` : `<i class="${cls}" title="${n > x.today && !p ? '' : esc(t)}"></i>`;
    }
    const g = x.per === 'week' && x.got.get(x.at(start + w * 7)), m = E.show(new E.Day(Math.min(Math.max(x.today, start + w * 7), start + w * 7 + 6))).split(' ')[2]; h += `<div>${col}${x.per === 'week' ? `<u class="${g && g.a >= x.times ? 'ok' : ''}"></u>` : ''}</div>`; months += `<span>${m !== was ? m : ''}</span>`; was = m;
  }
  return `<div class="cal"><div class="mo">${months}</div><div class="wk">${h}</div></div>`;
}
/* ---------- graphs ----------
   Kept with a goal as settings only (goal.graphs, see graphs.js); the numbers are read from the sheets each time. */
let drawn = new Map(), worked = new WeakMap(), graphN = 0;           // drawn: what each graph on screen shows, for pointing at it
const dateOfRow = (c, g) => { const d = c.cols.find(k => k.id === g.date); return w => d ? E.dayOf(calc.value(c, w, d)) : null; };
function graphData(c, g, x) { let m = worked.get(calc); if (!m) worked.set(calc, m = new Map()); const key = g.sheet + g.date + JSON.stringify(x); if (!m.has(key)) m.set(key, Graphs.run(calc, c, x, dateOfRow(c, g), Date.parse(E.todayIso()) / 864e5, S.week_starts === 'sunday')); return m.get(key); }
const whenOf = (n, per, long) => { const [, d, m, y] = E.show(new E.Day(n)).split(' '); return per === 'year' ? y : per === 'month' ? `${m} ${long ? y : y.slice(2)}` : `${d} ${m}${long ? ' ' + y : ''}`; };
const pointText = (x, p) => `${x.per === 'week' ? 'Week of ' : ''}${whenOf(p.n, x.per, true)}${p.now ? ' so far' : ''}: ${E.show(p.v)}`;
function graphHtml(x, r, w, h, head) {
  const id = 'g' + ++graphN, cap = `<figcaption>${head}<span>${r.points.length ? esc(pointText(x, r.points.at(-1))) : ''}</span></figcaption>`;
  if (!r.points.length) return `<figure class="graph" style="width:${w}px">${cap}<p>${esc(r.error || (r.skipped ? 'Nothing to draw: ' + (r.why || 'the results are not numbers') + '.' : 'No numbers here yet. They appear once there are dated entries to read.'))}</p></figure>`;
  const P = r.points, vs = P.map(p => p.v), bar = x.kind !== 'line', T = Graphs.ticks(bar ? Math.min(0, ...minmax(vs)) : minmax(vs)[0], bar ? Math.max(0, ...minmax(vs)) : minmax(vs)[1]), lo = T[0], hi = T.at(-1), wide = Math.max(...T.map(t => E.show(t).length)) * 7.4 + 8;
  const L = wide, R = w - 6, top = 8, bot = h - 22, n0 = P[0].n, n1 = Graphs.next(P.at(-1).n, x.per), X = n => L + (n - n0) / (n1 - n0) * (R - L), Y = v => bot - (v - lo) / (hi - lo) * (bot - top), mid = p => (X(p.n) + X(Graphs.next(p.n, x.per))) / 2;
  let out = T.map(t => `<path class="${t === 0 && bar ? 'base' : 'rule'}" d="M${L} ${Y(t).toFixed(1)}H${R}"/><text x="${L - 6}" y="${(Y(t) + 4).toFixed(1)}" text-anchor="end">${esc(E.show(t))}</text>`).join('');
  let at = -99; const need = x.per === 'year' ? 40 : 62; for (const p of P) { const m = mid(p); const tx = Math.max(L + 16, m); if (tx - at < need || tx > R - 16) continue; out += `<text x="${tx.toFixed(1)}" y="${h - 5}" text-anchor="middle">${esc(whenOf(p.n, x.per))}</text>`; at = tx; }
  if (bar) for (const p of P) {
    const a = X(p.n), b = X(Graphs.next(p.n, x.per)), full = b - a, bw = Math.min(24, Math.max(1, full - (full > 5 ? 2 : full > 2 ? .6 : 0))), l = (a + b - bw) / 2, y0 = Y(0), y1 = Y(p.v), q = Math.min(4, bw / 2, Math.abs(y0 - y1)), s = y1 < y0 ? 1 : -1;
    if (p.v) out += `<path class="${p.now ? 'bar now' : 'bar'}" d="M${l.toFixed(2)} ${y0.toFixed(2)}V${(y1 + s * q).toFixed(2)}q0 ${-s * q} ${q} ${-s * q}h${(bw - 2 * q).toFixed(2)}q${q} 0 ${q} ${s * q}V${y0.toFixed(2)}z"/>`;
  } else { out += `<path class="line" d="M${P.map(p => mid(p).toFixed(1) + ' ' + Y(p.v).toFixed(1)).join('L')}"/>`; const few = P.length < 40 ? P : [P.at(-1)]; out += few.map(p => `<circle class="${p.now ? 'dot now' : 'dot'}" cx="${mid(p).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="4"/>`).join(''); }
  drawn.set(id, { x, P, mid: P.map(mid) }); if (drawn.size > 60) drawn.delete(drawn.keys().next().value);
  const [a, b] = minmax(vs); return `<figure class="graph" data-id="${id}" style="width:${w}px">${cap}<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" tabindex="0" role="img" aria-label="${esc(`${Graphs.title(x)}. ${P.length} points from ${whenOf(P[0].n, x.per, true)}. Lowest ${E.show(a)}, highest ${E.show(b)}, latest ${E.show(vs.at(-1))}.`)}">${out}<path class="cross" d="M-9 ${top}V${bot}"/></svg></figure>`;
}
const minmax = l => l.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, -Infinity]);
/* Point at a graph, or use the arrow keys on it, to read one value */
function pointAt(fig, i) { const d = drawn.get(fig?.dataset.id); if (!d) return; i = Math.max(0, Math.min(d.P.length - 1, i)); fig.dataset.at = i; fig.querySelector('figcaption span').textContent = pointText(d.x, d.P[i]); fig.querySelector('.cross').setAttribute('transform', `translate(${d.mid[i] + 9})`); }
function pointGraph(e) { const svg = e.target.closest?.('.graph svg'); if (!svg) return; const fig = svg.parentNode, d = drawn.get(fig.dataset.id); if (!d) return; const b = svg.getBoundingClientRect(), x = (e.clientX - b.left) * svg.viewBox.baseVal.width / b.width; let i = 0; d.mid.forEach((m, j) => { if (Math.abs(m - x) < Math.abs(d.mid[i] - x)) i = j; }); pointAt(fig, i); }
document.addEventListener('pointermove', pointGraph); document.addEventListener('pointerdown', pointGraph);
document.addEventListener('keydown', e => { const fig = e.target.closest?.('.graph'), go = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!fig || !go || e.target.tagName !== 'svg') return; e.preventDefault(); e.stopPropagation(); const d = drawn.get(fig.dataset.id); if (d) pointAt(fig, +(fig.dataset.at ?? d.P.length) + go); }, true);
function graphsHtml(g, c) { const w = phone() ? Math.min(520, innerWidth - 24) : 400; graphN = 0; return `<div class="graphs">${(g.graphs || []).map(x => graphHtml(x, graphData(c, g, x), w, 170, `<button data-graph="${esc(x.id)}" title="Change this graph">${esc(Graphs.title(x))}</button>`)).join('')}<button class="btn" data-graph="new">Add graph</button></div>`; }
$('peek').addEventListener('click', e => { const b = e.target.closest('[data-graph]'), g = goalAt(sel.r); if (b && g) graphDialog(g, b.dataset.graph === 'new' ? null : g.graphs?.find(x => x.id === b.dataset.graph)); });
/* A column as it is typed in a graph's formula */
const inFormula = n => /^[A-Za-z_]\w*( [A-Za-z_]\w*)*$/.test(n) && !/^(true|false)$/i.test(n) ? n : `[${n}]`;
function graphDialog(goal, old) {
  const home = sheetAt(goal.sheet); if (!home) return; const c = home.c, date = dateOfRow(c, goal), root = sheetName(home), levels = Graphs.levels(calc, c, date), own = c.cols.find(k => k.id === goal.col), ownName = own && habitName(c, goal);
  const key = p => JSON.stringify(p.map(t => t.trim().toLowerCase())), first = l => (l.cols.find(k => k.nums) || {}).name, top = levels[0], start = top?.cols.some(k => k.nums && k.name === ownName) ? top : levels.findLast(l => l.nums) || top;
  const g = old ? structuredClone(old) : { id: E.uid(), path: start.path, f: start === top && ownName && first(start) ? inFormula(ownName) : first(start) ? inFormula(first(start)) : '', how: first(start) ? 'sum' : 'count', per: 'week', kind: 'bar' };
  if (!levels.some(l => key(l.path) === key(g.path))) levels.push({ path: g.path, cols: [], nums: 0 }); let typed = !!old;
  const opts = (l, v) => l.map(([a, t]) => `<option value="${a}" ${String(a) === String(v) ? 'selected' : ''}>${esc(t)}</option>`).join(''), level = () => levels.find(l => key(l.path) === key(g.path));
  dialog(`<h2>${old ? 'Change graph' : 'New graph'}</h2><div id="gr-r"></div><div class="goal">
    <label>Read from<select id="gr-l">${levels.map((l, i) => `<option value="${i}" ${l === level() ? 'selected' : ''}>${esc([root, ...l.path].join(' \u2192 '))}</option>`).join('')}</select></label>
    <label>Formula for each row<input id="gr-f" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Reps * Weight, or B * C"></label><div id="gr-c" class="chips"></div>
    <fieldset class="four"><legend>Show</legend><select id="gr-h" aria-label="How to combine the rows">${opts(Graphs.HOWS, g.how)}</select><select id="gr-p" aria-label="Per">${opts(Graphs.PERS.map(([a, t]) => [a, 'per ' + t]), g.per)}</select><select id="gr-s" aria-label="How far back">${opts([['', 'all time'], [12, 'last 12 months'], [3, 'last 3 months']], g.span || '')}</select><select id="gr-k" aria-label="Kind">${opts([['bar', 'bars'], ['line', 'line']], g.kind)}</select></fieldset>
    <div class="two"><label>Only rows that mention<input id="gr-o" autocomplete="off" list="gr-ol" placeholder="anything"><datalist id="gr-ol"></datalist></label><label>Name<input id="gr-n" autocomplete="off"></label></div></div>
    <div class="row"><button class="btn hot" value="save">${old ? 'Save' : 'Add graph'}</button>${old ? '<button class="btn" value="del">Delete graph</button>' : ''}<button class="btn" value="close">Close</button></div>`, act => {
    const t = book.streaks.find(x => x.id === goal.id); if (!t) return;
    if (act === 'save') { read(); const e = graphData(c, goal, g).error; if (e) return toast(e), false; change(() => { const l = t.graphs || []; t.graphs = old && l.some(x => x.id === g.id) ? l.map(x => x.id === g.id ? g : x) : [...l, g]; }); }
    if (act === 'del') { change(() => { t.graphs = t.graphs.filter(x => x.id !== g.id); if (!t.graphs.length) delete t.graphs; }); undoToast('Deleted the graph. Your entries are still there.'); }
  });
  $('gr-f').value = g.f; $('gr-o').value = g.only || ''; $('gr-n').value = g.name || '';
  { const words = new Set(), go = k => { for (const w of k.sheet.rows) for (const x of k.cols) { const v = w.cells[x.id]; if (E.isSheet(v)) { if (v.t) words.add(v.t); const ch = calc.child(k, w, x); if (ch) go(ch); } else if (typeof v === 'string' && v[0] !== '=' && v.length < 60) words.add(v); if (words.size > 300) return; } }; go(c); $('gr-ol').innerHTML = [...words].sort().map(t => `<option value="${esc(t)}">`).join(''); }
  const draw = () => {
    $('gr-c').innerHTML = (l => l.some(k => k.nums) ? l.filter(k => k.nums) : l)(level()?.cols || []).map(k => `<button type="button" data-n="${esc(inFormula(k.name))}" title="Column ${k.letter}">${esc(k.name)}${k.name === k.letter ? '' : ` <i>${k.letter}</i>`}</button>`).join('');
    const r = graphData(c, goal, g), w = Math.max(260, Math.min(620, $('gr-r').clientWidth || 480)); $('gr-n').placeholder = Graphs.title({ ...g, name: '' });
    $('gr-r').innerHTML = graphHtml(g, r, w, 210, `<b>${esc(Graphs.title(g))}</b>`) + (r.points.length ? `<p>${E.show(r.used)} row${r.used === 1 ? '' : 's'} counted${r.skipped ? `, ${E.show(r.skipped)} left out because the result is not a number` : ''}.</p><details><summary>All values</summary><table>${r.points.slice().reverse().map(p => `<tr><th>${esc(whenOf(p.n, g.per, true))}</th><td>${esc(E.show(p.v))}</td></tr>`).join('')}</table></details>` : '');
  };
  let seen = ''; const read = () => {
    const l = levels[$('gr-l').value]; if (key(l.path) !== key(g.path)) { g.path = l.path; if (!typed) { g.f = first(l) ? inFormula(first(l)) : ''; $('gr-f').value = g.f; g.how = first(l) ? g.how : 'count'; $('gr-h').value = g.how; } }
    const set = (k, v) => { if (v) g[k] = v; else delete g[k]; }; if ($('gr-f').value !== g.f) typed = true; g.f = $('gr-f').value; g.how = $('gr-h').value; g.per = $('gr-p').value; g.kind = $('gr-k').value; set('span', +$('gr-s').value); set('only', $('gr-o').value.trim()); set('name', $('gr-n').value.trim());
    const now = JSON.stringify(g); if (now !== seen) { seen = now; draw(); }
  };
  for (const id of ['gr-l', 'gr-f', 'gr-h', 'gr-p', 'gr-s', 'gr-k', 'gr-o', 'gr-n']) $(id).oninput = read;
  $('gr-c').onclick = e => { const b = e.target.closest('button'), f = $('gr-f'); if (!b) return; const a = f.selectionStart ?? f.value.length, before = f.value.slice(0, a), gap = /[\w\])]\s*$/.test(before) ? ' * ' : ''; f.setRangeText(gap + b.dataset.n, a, f.selectionEnd ?? a, 'end'); f.focus(); read(); };
  dlg.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); read(); } }; read();
}
const colPath = k => `[${k.name}]`;
function streakFormula(fn, g, page = '') { const d = ctx.cols.find(k => k.id === g.date), h = ctx.cols.find(k => k.id === g.col), p = page && E.tabText(page); return `=${fn}(${p}${colPath(d)},${h ? p + colPath(h) : ''},${g.times},"${g.per}"${g.sum ? ',"sum"' : ''})`; }
/* ---------- reading and writing cells ---------- */
function put(r, c, value) {                            // r is a visible row
  const i = rowIx(r); if (value === undefined && (!ctx.cols[c] || !ctx.sheet.rows[i])) return; makeCols(c);
  while (ctx.sheet.rows.length <= i) ctx.sheet.rows.push(E.newRow());
  const cells = ctx.sheet.rows[i].cells; if (value === undefined) delete cells[ctx.cols[c].id]; else cells[ctx.cols[c].id] = value;
}
function openCell(r = sel.r, c = sel.c) {
  const now = rowAt(r)?.cells[colAt(c).id], to = link(now); if (to) return openTab(to); if (now?.f) return openFile(now.f);
  if (goalAt(r)) return streakDialog(goalAt(r)); if (locked()) return refuse();
  if (now === undefined && ctx.cols[c]?.fill) { const t = hintsFor(r, c).find(x => x.why === 'pattern'); if (t && t.k !== 'text') { takeHint(r, c, t); const v = rowAt(r).cells[ctx.cols[c].id]; if (v?.f) return openFile(v.f); } }
  let col = colAt(c), row = rowAt(r); const raw = row?.cells[col.id];
  if (!E.isSheet(raw)) change(() => {
    const T = E.templates(book).get(col.use), s = T ? E.fromTemplate(T) : E.newSheet(), t = typeof raw === 'string' && raw[0] === '=' ? '' : raw?.d ? E.show(new E.Day(Date.parse(raw.d) / 864e5)) : E.inputText(raw);
    if (typeof raw === 'string' && raw[0] === '=') toast('The formula in this cell was replaced by the sheet.', 'Undo', () => step(undo, redo));
    const at = rowIx(r); put(r, c, t ? { s, t } : { s }); col = ctx.cols[c]; row = ctx.sheet.rows[at];
  });
  goTo([...st.path, { row: row.id, col: col.id }]);
}
function goUp(depth = st.path.length - 1) {
  if (st.file) return closeFile(); if (depth < 0 && tab() !== book.tabs[0]) return goTo([], null, book.tabs[0]); if (depth < 0) return; const p = st.path[depth], path = st.path.slice(0, depth); goTo(path);
  const r = p ? vis.findIndex(i => ctx.sheet.rows[i].id === p.row) : 0, c = p ? ctx.cols.findIndex(k => k.id === p.col) : 0;
  select(Math.max(0, r), Math.max(0, c)); reveal(); paint();
}
function siblings() { const h = holder(), list = E.visible(calc, h.ctx).map(i => h.ctx.sheet.rows[i]).filter(r => E.isSheet(r.cells[h.col.id])); return { list, i: list.indexOf(h.row), h }; }
function sibling(d) { const s = siblings(), r = s.list[s.i + d]; if (r) goTo([...st.path.slice(0, -1), { row: r.id, col: s.h.col.id }]); }

/* ---------- editing ---------- */
function startEdit(text) {
  const col = colAt(sel.c), raw = rowAt(sel.r)?.cells[col.id];
  if (locked() && !canEdit(sel.r, sel.c)) return refuse();
  sel.r2 = sel.r; sel.c2 = sel.c; reveal(); if (sel.r < win[0] || sel.r >= win[1]) body(); paint();
  const td = cellEl(sel.r, sel.c); if (!td) return; const ed = document.createElement('input'); ed.id = 'ed'; ed.autocomplete = 'off'; ed.spellcheck = false; ed.setAttribute('aria-label', col.name);
  const pickDate = text === undefined && col.type === 'date' && (raw === undefined || raw.d);
  if (pickDate) ed.type = 'date'; else if (col.type === 'number') ed.inputMode = 'text';
  ed.value = text ?? (raw === undefined && col.type === 'formula' ? col.formula || '' : E.inputText(raw));
  Object.assign(ed.style, { left: td.offsetLeft + 'px', top: td.offsetTop + 'px', width: Math.max(td.offsetWidth, pickDate ? 170 : 90) + 'px', height: td.offsetHeight + 'px' });
  $('grid').append(ed); edit = { el: ed, r: sel.r, c: sel.c, col, was: text === undefined ? ed.value : null }; ed.focus({ preventScroll: true }); if (!pickDate) ed.setSelectionRange(ed.value.length, ed.value.length);
  ed.oninput = e => { if (!pickDate) { if (e) popup(ed); $('fx').value = ed.value; ed.style.width = Math.max(td.offsetWidth, Math.min(420, ed.scrollWidth + 14)) + 'px'; } };
  ed.onblur = () => stopEdit(true); ed.oninput(); if (!pickDate && (text !== undefined || ed.value === '' || locked())) popup(ed);
}
/* ---------- the popup while typing: templates, keywords, earlier values, and formula parts ---------- */
let fxAt = null, pop = null;                                       // { el, items, at }
const editing = () => edit ? { r: edit.r, c: edit.c } : fxAt;
function offers(el) {
  const at = editing(); if (!at || el.type === 'date') return []; const col = colAt(at.c), text = el.value, low = text.trim().toLowerCase(), out = [];
  const cur = el.selectionStart ?? text.length, left = text.slice(0, cur);
  if (locked()) { const a = spec(rowIx(at.r))?.[2]; if (['files', 'streaks'].includes(locked())) return []; return Array.isArray(a) ? a.map(v => ({ text: v, tag: 'setting', cls: word(v), write: v })) : []; }
  if (text[0] === '=') {
    if ((left.match(/"/g) || []).length % 2) return []; let m;
    if ((m = /((?:[A-Za-z_]\w*!|'[^']+'!)?)((?:\[[^\]]*\]\.)*)\[([^\]]*)$/.exec(left))) {
      const p = m[1] && E.page(book, m[1].slice(0, -1).replace(/^'|'$/g, '')); let cols = p ? E.colsOf(p.sheet, p.tpl) : ctx.cols;
      for (const [, n] of m[2].matchAll(/\[([^\]]*)\]/g)) if (!E.same(n, '#all')) cols = [...new Set(cols.filter(c => E.same(c.name, n)).flatMap(c => E.kidCols(book, c)))];
      const names = [...new Set([...(m[1] || m[2] ? [] : ['#All']), ...cols.map(c => c.name)])];
      return names.filter(n => n.toLowerCase().includes(m[3].toLowerCase())).slice(0, 9).map(n => ({ text: n, tag: 'column', from: cur - m[3].length, put: n + ']', first: true }));
    }
    if (!(m = /(?:^|[^\w\]!.])([A-Za-z_]\w*)$/.exec(left))) return []; const w = m[1].toLowerCase();
    for (const f of [...E.FUNCTIONS, 'TRUE', 'FALSE']) if (f.toLowerCase().startsWith(w)) out.push({ text: f, tag: /^(TRUE|FALSE)$/.test(f) ? 'keyword' : 'function', cls: word(f), from: cur - w.length, put: /^(TRUE|FALSE)$/.test(f) ? f : f + '(', first: true });
    const h = book.tabs[0].sheet; for (const r of h.rows) for (const c of h.cols) { const v = r.cells[c.id]; if (E.isSheet(v) && v.t && v.t.toLowerCase().startsWith(w)) out.push({ text: v.t, tag: 'page', from: cur - w.length, put: (/^[A-Za-z_]\w*$/.test(v.t) ? v.t : "'" + v.t.replace(/'/g, "''") + "'") + '!', first: true }); }
    return out.slice(0, 9);
  }
  if (!edit || rowAt(at.r)?.cells[col.id] === undefined) for (const t of hintsFor(at.r, at.c)) if (said(t).toLowerCase().includes(low)) out.push({ text: said(t), tag: t.why, hint: t, first: !low && !out.length });
  const isMd = /[^\s/]\.md$/i.test(low), fileKey = low.replace(/\.md$/, '');
  if (low && !(E.isSheet(rowAt(at.r)?.cells[col.id]))) { for (const f of book.files) if (f.name.toLowerCase().includes(fileKey)) out.push({ text: f.name + '.md', tag: 'text file', file: f.name, first: isMd && E.same(f.name, fileKey) }); if (isMd && !E.findFile(book, fileKey)) out.unshift({ text: text.trim(), tag: 'new text file', file: text.trim(), first: true }); if (isMd) return out.filter((o, i) => !o.hint || !out.some((p, j) => j !== i && p.text === o.text)).slice(0, 9); }
  const slash = /^(.*?)\s*\/([^/]*)$/.exec(text), key = slash ? slash[2].trim().toLowerCase() : low, inTpl = tab() === book.tabs[2] && !st.path.length;
  if (!inTpl) for (const { name, T } of E.templateList(book)) if (T !== ctx.sheet && name.toLowerCase().includes(key)) out.push({ text: name, tag: 'template', tpl: T, name: slash && slash[1].trim() || '', first: !!slash });
  if (slash && out.length) return out.slice(0, 9);
  const named = typeof rowAt(at.r)?.cells[col.id] === 'object' && !rowAt(at.r).cells[col.id].d, t = E.todayIso(), day = d => E.nToIso(Date.parse(t) / 864e5 + d);
  if (!named && col.type !== 'number') { if (col.type !== 'date' && col.type !== 'sheet') for (const w of ['TRUE', 'FALSE']) if (w.toLowerCase().startsWith(low)) out.push({ text: w, tag: 'keyword', cls: word(w), write: w }); if (col.type !== 'text' && col.type !== 'check' && col.type !== 'sheet') for (const [w, d] of [['today', 0], ['yesterday', -1], ['tomorrow', 1]]) if (w.startsWith(low) && (low || col.type === 'date')) out.push({ text: w, tag: 'date', write: day(d) }); }
  if (low && !named && col.type !== 'date' && col.type !== 'number') for (const w of words.keys()) if (w.startsWith(low) && !['true', 'false', 'none', low].includes(w)) out.push({ text: w, tag: 'keyword', cls: word(w), write: w });
  /* words already used in this column, in every sheet that shares it */
  const seen = new Map(); if (!col.ghost && col.type !== 'date') E.walk(book, (s, tpl) => { if (seen.size < 400 && E.colsOf(s, tpl).includes(col)) for (const r of s.rows) { const x = r.cells[col.id], v = E.isSheet(x) ? x.t : x; if (typeof v === 'string' && v && v[0] !== '=' && v.length < 80) seen.set(v.toLowerCase(), v); } });
  const used = [...seen].filter(([k]) => k !== low && k.includes(low) && !out.some(o => o.text.toLowerCase() === k)).slice(0, 6).map(([k, v]) => ({ text: v, tag: 'used before', cls: word(v), write: v }));
  const seenText = new Set(), one = l => l.filter(o => { const k = o.text.toLowerCase(); return !seenText.has(k) && seenText.add(k); });
  return one(low ? [...out.filter(o => o.hint), ...used, ...out.filter(o => !o.hint)] : [...out.slice(0, 6), ...used]).slice(0, 9);
}
function popup(el) {
  const items = offers(el), p = $('pop'); if (!items.length) return closePop(); pop = { el, items, at: items[0].first ? 0 : -1 }; drawPop(); p.hidden = false;
  const b = el.getBoundingClientRect(), h = p.offsetHeight, below = innerHeight - b.bottom > h + 8 || b.top < h + 8; p.style.left = Math.max(4, Math.min(b.left, innerWidth - p.offsetWidth - 4)) + 'px'; p.style.top = (below ? b.bottom + 2 : b.top - h - 2) + 'px';
}
const drawPop = () => { $('pop').innerHTML = pop.items.map((o, i) => `<div role="option" data-i="${i}" aria-selected="${i === pop.at}"><span class="${(o.cls || '').trim()}">${esc(o.name ? o.name + ' / ' + o.text : o.text)}</span><small>${o.tag}</small></div>`).join(''); $('pop').children[pop.at]?.scrollIntoView({ block: 'nearest' }); };
const closePop = () => { pop = null; $('pop').hidden = true; };
/* Arrow keys pick, Tab or Enter takes the picked one, Escape closes. Returns true when the key was used. */
function popKey(e) {
  if (!pop) return false; const k = e.key, n = pop.items.length;
  if (k === 'ArrowDown' || k === 'ArrowUp') { pop.at = k === 'ArrowDown' ? (pop.at + 1) % n : (pop.at <= 0 ? n : pop.at) - 1; pop.moved = true; drawPop(); }
  else if (k === 'Escape') closePop();
  else if (pop.at >= 0 && (k === 'Tab' || (k === 'Enter' && (pop.moved || pop.items[pop.at].tpl || pop.items[pop.at].file)))) take(pop.at);
  else return false;
  e.preventDefault(); e.stopPropagation(); return true;
}
function take(i) {
  const o = pop.items[i], el = pop.el, at = editing(); closePop();
  if (o.put) { let end = el.selectionStart; if (o.put.endsWith(']') && el.value[end] === ']') end++; el.setRangeText(o.put, o.from, end, 'end'); el.dispatchEvent(new Event('input')); el.focus(); return; }
  if (edit) stopEdit(false); else { fxAt = null; fx.blur(); }
  if (o.hint) takeHint(at.r, at.c, o.hint); else if (o.file) linkFile(at.r, at.c, o.file); else if (o.tpl) applyTemplate(at.r, at.c, o.tpl, o.name || '', o.text); else write(at.r, at.c, o.write); $('grid').focus({ preventScroll: true });
}
$('pop').onpointerdown = e => { e.preventDefault(); const i = e.target.closest('[data-i]')?.dataset.i; if (i !== undefined) take(+i); };
/* ---------- text files ---------- */
function linkFile(r, c, name, text) { const nm = String(name).trim().replace(/\.(md|markdown|txt)$/i, ''); let f; change(() => { f = text === undefined && E.findFile(book, nm) || E.newFile(book, nm, text); put(r, c, { f: f.id }); }); return f; }
let base = null, seeing = false;                      // base: the workbook as it was when the file was opened, so a visit is one undo step
function openFile(id, look = false) { stopEdit(true); leaveFile(); qOpen = false; seeing = look; st.file = id; base = saved; redraw(); if (look || id === 'help') { $('mdout').tabIndex = -1; $('mdout').focus({ preventScroll: true }); $('mdout').scrollTop = 0; } else { const t = $('md'); t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }
function leaveFile() { if (!st.file) return; saveFile(); if (base !== null && base !== saved) { undo.push(base); redo = []; } base = null; st.file = null; }
function closeFile() { leaveFile(); redraw(); reveal(); paint(); $('grid').focus({ preventScroll: true }); }
let fileT = 0;
function saveFile() { clearTimeout(fileT); fileT = 0; const f = fileNow(), t = $('md').value; if (!f || f.fixed || $('md').dataset.id !== f.id || f.text === t) return; f.text = t; saved = JSON.stringify(book); store(); }
function drawFile(f) {
  if (f.fixed) seeing = true; $('mdbar').hidden = !!f.fixed; const t = $('md'); if (t.dataset.id !== f.id || (t.value !== f.text && !fileT)) { t.dataset.id = f.id; t.value = f.text; t.scrollTop = 0; }
  t.hidden = seeing; $('mdout').hidden = !seeing; $('mdsee').setAttribute('aria-pressed', seeing); for (const b of $('mdbar').querySelectorAll('[data-md]')) b.disabled = seeing; if (seeing) $('mdout').innerHTML = render(t.value);
}
function see() { saveFile(); seeing = !seeing; drawFile(fileNow()); (seeing ? $('mdsee') : $('md')).focus(); }
$('md').oninput = () => { clearTimeout(fileT); fileT = setTimeout(saveFile, 300); };
$('mdsee').onclick = see;
$('mdbar').onpointerdown = e => { if (e.target.closest('[data-md]')) e.preventDefault(); };
$('mdbar').onclick = e => { const b = e.target.closest('[data-md]'); if (b) format(b.dataset.md); };
/* Typed through the browser so its own undo keeps working */
function typeIn(text, a, b) { const t = $('md'); t.focus(); t.setSelectionRange(a, b); if (!(text ? document.execCommand('insertText', false, text) : a === b || document.execCommand('delete'))) { t.setRangeText(text, a, b, 'end'); t.oninput(); } }
function format(k) {
  const t = $('md'), v = t.value, a = t.selectionStart, b = t.selectionEnd, wrap = { b: '**', i: '*', s: '~~', code: '`' }[k];
  if (k === 'code' && v.slice(a, b).includes('\n')) { typeIn('```\n' + v.slice(a, b) + '\n```', a, b); return; }
  if (wrap) {
    const n = wrap.length, on = v.slice(a - n, a) === wrap && v.slice(b, b + n) === wrap && !(k === 'i' && v[a - 2] === '*' && v[a - 3] !== '*');
    if (on) { typeIn(v.slice(a, b), a - n, b + n); t.setSelectionRange(a - n, b - n); } else { typeIn(wrap + v.slice(a, b) + wrap, a, b); t.setSelectionRange(a + n, b + n); } return;
  }
  if (k === 'link') { const s = v.slice(a, b) || 'text'; typeIn(`[${s}](https://)`, a, b); t.setSelectionRange(a + s.length + 3, a + s.length + 11); return; }
  const from = v.lastIndexOf('\n', a - 1) + 1, end = v.indexOf('\n', b > a && v[b - 1] === '\n' ? b - 1 : b), to = end < 0 ? v.length : end, lines = v.slice(from, to).split('\n');
  const mark = { h1: () => '# ', h2: () => '## ', ul: () => '- ', task: () => '- [ ] ', ol: i => i + 1 + '. ', q: () => '> ' }[k], any = /^(#{1,6} |[-*] \[[ xX]\] |[-*] |\d+\. |> )/, off = lines.every((l, i) => (any.exec(l)?.[0] || '').replace(/\d+/, '1').replace(/x/i, ' ') === mark(0));
  const next = lines.map((l, i) => (off ? '' : mark(i)) + l.replace(any, '')).join('\n'); typeIn(next, from, to); if (lines.length > 1) t.setSelectionRange(from, from + next.length);
}
$('md').onkeydown = e => {
  const t = e.target, cmd = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(); if (e.isComposing) return;
  if (k === 'enter' && !cmd && !e.shiftKey && t.selectionStart === t.selectionEnd) {   // carry lists on to the next line
    const v = t.value, a = t.selectionStart, from = v.lastIndexOf('\n', a - 1) + 1, m = /^(\s*)([-*] \[[ xX]\] |[-*] |(\d+)\. |> )(.*)$/.exec(v.slice(from, a)); if (!m) return;
    e.preventDefault(); if (!m[4].trim()) return typeIn('', from, a); typeIn('\n' + m[1] + (m[3] ? +m[3] + 1 + '. ' : m[2].replace(/x/i, ' ')), a, a);
  }
};
/* A small Markdown reader. Everything is escaped first, so a file can never run anything. */
function render(src) {
  const inline = s => { const keep = []; s = esc(s).replace(/`([^`]+)`/g, (_, c) => '\u0001' + (keep.push(`<code>${c}</code>`) - 1) + '\u0002');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => '\u0001' + (keep.push(`<a href="${u}" target="_blank" rel="noopener">`) - 1) + '\u0002' + t + '</a>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^\w*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>').replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, '$1<i>$2</i>').replace(/~~(.+?)~~/g, '<s>$1</s>');
    return s.replace(/\u0001(\d+)\u0002/g, (_, i) => keep[i] ?? ''); };
  const L = src.replace(/[\u0001\u0002]/g, '').split('\n'); let h = '', list = '', para = [];
  const shut = () => { if (para.length) { h += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } if (list) { h += `</${list}>`; list = ''; } }, open = t => { if (list !== t || para.length) { shut(); h += `<${t}>`; list = t; } };
  for (let i = 0; i < L.length; i++) {
    const l = L[i]; let m;
    if (/^```/.test(l)) { shut(); const c = []; while (++i < L.length && !/^```/.test(L[i])) c.push(L[i]); h += `<pre>${esc(c.join('\n'))}</pre>`; }
    else if ((m = /^(#{1,6}) (.*)$/.exec(l))) { shut(); const n = Math.min(6, m[1].length + 1); h += `<h${n}>${inline(m[2])}</h${n}>`; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { shut(); h += '<hr>'; }
    else if ((m = /^(\s*)[-*] \[([ xX])\] (.*)$/.exec(l))) { open('ul'); h += `<li class="t" style="margin-left:${m[1].length * 10}px"><label><input type="checkbox" data-line="${i}" ${m[2] === ' ' ? '' : 'checked'}><span>${inline(m[3])}</span></label></li>`; }
    else if ((m = /^(\s*)[-*] (.*)$/.exec(l))) { open('ul'); h += `<li style="margin-left:${m[1].length * 10}px">${inline(m[2])}</li>`; }
    else if ((m = /^(\s*)(\d+)\. (.*)$/.exec(l))) { open('ol'); h += `<li value="${+m[2]}" style="margin-left:${m[1].length * 10}px">${inline(m[3])}</li>`; }
    else if (/^>/.test(l)) { shut(); const c = [l]; while (/^>/.test(L[i + 1] ?? '')) c.push(L[++i]); h += `<blockquote>${c.map(x => inline(x.replace(/^> ?/, ''))).join('<br>')}</blockquote>`; }
    else if (!l.trim()) shut(); else { if (list) shut(); para.push(l); }
  }
  shut(); return h || '<p class="dim">Nothing here yet.</p>';
}
$('mdout').onchange = e => { if (st.file === 'help') return; const i = e.target.dataset.line; if (i === undefined) return; const L = $('md').value.split('\n'); L[i] = L[i].replace(/\[[ xX]\]/, e.target.checked ? '[x]' : '[ ]'); $('md').value = L.join('\n'); saveFile(); };
function newNote() { const raw = rowAt(sel.r)?.cells[colAt(sel.c).id]; if (raw?.f) return openFile(raw.f); if (E.isSheet(raw)) return toast('This cell holds a sheet. Pick another cell.'); openFile(linkFile(sel.r, sel.c, raw === undefined || (typeof raw === 'string' && raw[0] === '=') ? 'Untitled' : raw.d || E.inputText(raw)).id); }
function insertTemplate() {
  const list = E.templateList(book).filter(x => x.T !== ctx.sheet), raw = rowAt(sel.r)?.cells[colAt(sel.c).id], name = typeof raw === 'string' && raw[0] !== '=' ? raw : ''; if (raw?.f) return toast('This cell holds a text file. Pick another cell.');
  dialog(`<h2>Insert a template</h2>${list.length ? `<p>${E.isSheet(raw) ? 'The sheet in this cell keeps its contents and gains the template\'s columns.' : name ? `Makes a sheet named ${esc(name)}.` : 'Makes a new sheet in the selected cell.'}</p><div class="hits">${list.map((x, i) => `<button value="${i}">${esc(x.name)}<small>${esc([x.T.cols.filter(c => !c.auto).map(c => c.name).slice(0, 6).join(', '), x.T.rows.length ? x.T.rows.length + ' rows' : ''].filter(Boolean).join(' · ') || 'Empty')}</small></button>`).join('')}</div>` : '<p>No templates yet. Open or select a sheet, then choose Create template in the menu.</p>'}<div class="row"><button class="btn" value="close">Cancel</button></div>`, a => { const x = list[+a]; if (x) applyTemplate(sel.r, sel.c, x.T, name, x.name); });
  dlg.querySelector('.hits button')?.focus();
}
/* Turn a cell into a sheet from a template, or switch the sheet it already holds */
function applyTemplate(r, c, T, name, fallback) {
  const col = colAt(c), cur = rowAt(r)?.cells[col.id];
  change(() => E.restructure(book, () => {
    if (E.isSheet(cur)) { E.link(cur.s, E.layout(E.templates(book), cur.s, col), T); if (name) cur.t = name; if (!E.used({ sheet: cur.s })) cur.s.rows = T.rows.map(E.linkedRow); }
    else put(r, c, { s: E.fromTemplate(T), t: name || fallback });
  }));
}
function stopEdit(keep) { if (!edit) return; closePop(); const e = edit; edit = null; const text = e.el.value; e.el.onblur = null; e.el.remove(); if (keep && text !== e.was) write(e.r, e.c, text); else paint(); }
function write(r, c, text) {
  if (locked()) {
    const i = rowIx(r), d = spec(i), kind = locked(), no = m => { paint(); return toast(m); }; if (!canEdit(r, c)) { paint(); return refuse(); }
    if (kind === 'streaks') { const g = goalAt(r), t = text.trim(); return void change(() => { if (t) g.name = t; else delete g.name; }); }
    if (kind === 'files') {
      const nm = E.fileName(text.trim().replace(/\.(md|markdown|txt)$/i, '')), id = rowAt(r)?.cells.f?.f, f = book.files.find(x => x.id === id), other = nm && E.findFile(book, nm); if (!nm) return paint(); if (other && other !== f) return no('Another file has that name.');
      return void change(() => { if (f) f.name = nm; else E.newFile(book, nm); });
    }
    if (kind === 'shortcuts') {
      const v = E.combo(text), twin = v && v !== 'none' && E.KEYS.findIndex((k, j) => j !== i && ctx.sheet.rows[j].cells.v === v); if (!v) return no('Use keys like Ctrl+K, Alt+Shift+R or F2, or none to turn it off. Some keys belong to your browser.'); if (twin >= 0 && twin !== null && v !== 'none') return no(`${v} is already used for ${E.KEYS[twin][0]}.`);
      return void change(() => put(r, c, v));
    }
    const v = E.setting(i, text); if (v === null) return no(`${d[0]} can be ${Array.isArray(d[2]) ? d[2].join(' or ') : d[2] === 'time' ? 'off, or a time such as 20:00 or 8pm' : d[2] + ' to ' + d[3]}.`);
    change(() => put(r, c, v)); return reveal();
  }
  const col = colAt(c), at = rowIx(r), was = rowAt(r)?.cells[col.id], named = E.isSheet(was) || !!was?.f, t = text.trim();
  if (!named && t[0] !== '=' && /[^\s/]\.md$/i.test(t)) return linkFile(r, c, t);
  const { t: gone, ...kept } = named ? was : {}, v = named ? (t ? { ...kept, t } : kept) : E.parseInput(text, col.type === 'sheet' || col.type === 'formula' ? 'any' : col.type), nm = named ? t : ['string', 'number'].includes(typeof v) && String(v)[0] !== '=' ? String(v) : '';
  if (typeof v === 'string' && v[0] === '=') try { E.parse(v); } catch (e) { if (e instanceof E.Err) toast(e.why || e.code); }
  if (v === undefined && !rowAt(r)) return paint();
  if (col.type === 'formula' && v === col.formula) return paint();
  const old = !st.path.length && tab() === book.tabs[0] && was !== undefined && E.inputText(was), pg = old && E.page(book, old);
  change(() => { if (pg && nm && pg.row === rowAt(r) && pg.label === col) { if (E.page(book, nm) && !E.same(nm, old)) toast('Another page has that name, so formulas will use whichever comes first.'); E.renamePage(book, pg.name, nm); } put(r, c, v); });
  if (filtered() && v !== undefined && !vis.includes(at)) toast('Saved, but the filter is hiding that row.');
}
const fx = $('fx');

fx.onfocus = () => { stopEdit(true); fxAt = { r: sel.r, c: sel.c, was: fx.value, sheet: ctx.sheet.id }; };
fx.oninput = () => popup(fx);
fx.onblur = () => { closePop(); const a = fxAt; fxAt = null; if (a && ctx.sheet.id === a.sheet && fx.value !== a.was) write(a.r, a.c, fx.value); else if (ctx) paint(); };
fx.onkeydown = e => { if (popKey(e)) return; if (e.key === 'Enter') { e.preventDefault(); fx.blur(); select(sel.r + 1, sel.c); reveal(); paint(); $('grid').focus(); } else if (e.key === 'Escape') { if (fxAt) fx.value = fxAt.was; fx.blur(); $('grid').focus(); } e.stopPropagation(); };
/* While typing a formula, clicking a cell drops its address in */
const pointing = () => { const el = edit ? edit.el : document.activeElement === fx ? fx : null; return el && el.type !== 'date' && el.value[0] === '=' && /[=(,+\-*/^&<>:]\s*$/.test(el.value.slice(0, el.selectionStart)) ? el : null; };

/* ---------- mouse and touch ---------- */
let picked = -1, drag = null, tapAt = 0, tapKey = '';
$('grid').addEventListener('pointerdown', e => {
  if (e.target.id === 'ed' || e.target.id === 'fillh') return; const rz = e.target.closest('[data-rz]');
  if (rz && ctx.cols[+rz.dataset.rz] && !fit) { e.preventDefault(); const i = +rz.dataset.rz, c = ctx.cols[i], x = e.clientX, w = width(c), sh = document.querySelectorAll('#cg col')[i + 1]; let nw = w; rz.setPointerCapture(e.pointerId); rz.onpointermove = m => { nw = Math.max(60, Math.min(900, w + m.clientX - x)); sh.style.width = nw + 'px'; }; rz.onpointerup = rz.onpointercancel = () => { rz.onpointermove = null; if (nw !== w) change(() => { c.w = Math.round(nw); }); }; return; }
  const td = e.target.closest('td[data-r]'), el = pointing();
  if (el && td) { e.preventDefault(); el.setRangeText(E.colName(+td.dataset.c) + (rowIx(+td.dataset.r) + 1), el.selectionStart, el.selectionEnd, 'end'); el.dispatchEvent(new Event('input')); drag = 'point'; return; }
  if (e.pointerType !== 'mouse' || e.button || !td) return;
  stopEdit(true); if (document.activeElement === fx) fx.blur(); $('grid').focus({ preventScroll: true }); e.preventDefault();
  const r = +td.dataset.r, c = +td.dataset.c, key = r + ',' + c, twice = tapKey === key && e.timeStamp - tapAt < 450; tapKey = key; tapAt = e.timeStamp;
  if (twice && !e.shiftKey) { tapKey = ''; return activate(r, c); }
  select(r, c, e.shiftKey); drag = 'sel';
});
$('grid').addEventListener('pointermove', e => { if (drag !== 'sel') return; if (!e.buttons) { drag = null; return; } const td = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#gb td[data-r]'); if (td && (+td.dataset.r !== sel.r2 || +td.dataset.c !== sel.c2)) { tapKey = ''; select(+td.dataset.r, +td.dataset.c, true); } });
addEventListener('pointerup', () => { if (drag === 'sel') drag = null; });
/* In a Sheet column an empty cell opens as a new sheet; on Home a plain name does too */
/* An empty cell in a column that names its own files or sheets */
const patterned = (col, v) => v === undefined && !!col.fill && !locked() && (/\.md$/i.test(col.fill) || col.type === 'sheet') && hintsFor(sel.r, sel.c).some(x => x.why === 'pattern');
const opens = (col, v) => !!v?.f || (col.type === 'sheet' && (v === undefined || (!st.path.length && typeof v === 'string' && v[0] !== '='))) || !!link(v);
/* Double-click or Space on a setting moves to its next allowed value */
const cycle = r => { const i = rowIx(r), a = spec(i)?.[2]; if (!Array.isArray(a)) return false; write(r, 1, a[(a.indexOf(rowAt(r).cells.v) + 1) % a.length]); return true; };
const activate = (r, c) => { const col = colAt(c), v = rowAt(r)?.cells[col.id]; select(r, c); if (link(v) || v?.f || goalAt(r) || patterned(col, v)) openCell(r, c); else if (locked()) { if (c !== 1 || !cycle(r)) startEdit(); } else if (typeof v === 'boolean' || (v === undefined && col.type === 'check')) change(() => put(r, c, !v)); else if (E.isSheet(v) || opens(col, v)) openCell(r, c); else startEdit(); };
$('grid').addEventListener('click', e => {
  if (drag === 'point') { drag = null; return; } if (e.target.id === 'ed' || e.target.id === 'fillh' || e.target.closest('[data-rz]')) return;
  const h = e.target.closest('[data-h]'), rh = e.target.closest('[data-row]'), td = e.target.closest('td[data-r]');
  if (h) { stopEdit(true); const i = +h.dataset.h; return colDialog(ctx.cols[i] || null, i); }
  const lt = e.target.closest('[data-l]');
  if (lt) { stopEdit(true); const i = +lt.dataset.l, R = Math.max(0, vis.length - 1), again = sel.c === i && sel.c2 === i && !sel.r && sel.r2 === R && picked === i; if (again) return colDialog(ctx.cols[i] || null, i); if (e.shiftKey) sel = { r: 0, c: sel.c, r2: R, c2: i }; else sel = { r: 0, c: i, r2: R, c2: i }; paint(); picked = i; return $('grid').focus({ preventScroll: true }); }
  if (rh) { stopEdit(true); sel = { r: +rh.dataset.row, c: 0, r2: +rh.dataset.row, c2: Math.max(0, ctx.cols.length - 1) }; clampSel(); if (e.shiftKey) sel.r2 = sel.r; paint(); return $('grid').focus({ preventScroll: true }); }
  if (!td) return; const r = +td.dataset.r, c = +td.dataset.c;
  if (e.pointerType === 'mouse' || e.pointerType === '') return;
  const again = r === sel.r && c === sel.c; stopEdit(true); if (again) activate(r, c); else select(r, c);
});

/* ---------- keyboard ---------- */
$('grid').addEventListener('keydown', e => {
  tapKey = ''; const k = e.key, cmd = e.ctrlKey || e.metaKey;
  if (edit && locked() === 'shortcuts' && (cmd || e.altKey || /^F\d+$/.test(k)) && pressed(e)) { e.preventDefault(); e.stopPropagation(); edit.el.value = pressed(e); return; }   // press the keys instead of typing them
  if (!edit && action(e)) return;
  if (edit) {
    if (e.isComposing || popKey(e)) return;
    if (k === 'Enter' || k === 'Tab') { e.preventDefault(); stopEdit(true); $('grid').focus({ preventScroll: true }); move(k === 'Enter' ? (e.shiftKey ? -1 : 1) : 0, k === 'Tab' ? (e.shiftKey ? -1 : 1) : 0); }
    else if (k === 'Escape') { e.preventDefault(); stopEdit(false); $('grid').focus({ preventScroll: true }); }
    e.stopPropagation(); return;
  }
  const dir = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[k];
  if (dir && e.altKey) return;
  if (dir) { e.preventDefault(); if (cmd) { const r = dir[0] < 0 ? 0 : dir[0] ? Math.max(0, vis.length - 1) : sel.r2, c = dir[1] < 0 ? 0 : dir[1] ? Math.max(0, ctx.cols.length - 1) : sel.c2; select(r, c, e.shiftKey); after(); } else if (e.shiftKey) { select(sel.r2 + dir[0], sel.c2 + dir[1], true); after(); } else move(...dir); return; }
  const page = Math.max(1, Math.floor($('grid').clientHeight / ROW) - 2);
  if (k === 'PageDown' || k === 'PageUp') { e.preventDefault(); return move(k === 'PageUp' ? -page : page, 0); }
  if (k === 'Home') { e.preventDefault(); select(cmd ? 0 : sel.r, 0, e.shiftKey); return after(); }
  if (k === 'End') { e.preventDefault(); select(cmd ? Math.max(0, vis.length - 1) : sel.r, Math.max(0, ctx.cols.length - 1), e.shiftKey); return after(); }
  if (k === 'Tab') { const c = sel.c + (e.shiftKey ? -1 : 1); if (c < 0 || c >= colCount()) return; e.preventDefault(); return move(0, e.shiftKey ? -1 : 1); }
  if (k === 'Enter' || k === 'F2') { e.preventDefault(); const c = colAt(sel.c); const v = rowAt(sel.r)?.cells[c.id]; return k === 'Enter' && (link(v) || v?.f || goalAt(sel.r) || patterned(c, v) || (!locked() && (E.isSheet(v) || opens(c, v)))) ? openCell() : startEdit(); }
  if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); return clearCells(); }
  if (locked() && k === ' ') { e.preventDefault(); if (sel.c !== 1 || !cycle(sel.r)) refuse(); return; }
  if (k === ' ' && !cmd) { const c = ctx.cols[sel.c], v = c && rowAt(sel.r)?.cells[c.id]; if (typeof v === 'boolean' || c?.type === 'check') { e.preventDefault(); return change(() => put(sel.r, sel.c, !v)); } }
  if (k.length === 1 && !cmd && !e.altKey) { e.preventDefault(); startEdit(k); }
});
const after = () => { reveal(); const [a, b] = win; if (sel.r2 < a || sel.r2 >= b) body(); paint(); };
const move = (dr, dc) => { select(sel.r + dr, sel.c + dc); after(); };
/* ---------- the Android app ----------
   It runs these same pages and adds window.NestedApp. We send it today's goals for its widget and reminder;
   until = last day of the current period, next = last day of the one after, so it can roll over by itself. */
let phoneT = 0;
function tellPhone() {
  if (!window.NestedApp) return; clearTimeout(phoneT);
  phoneT = setTimeout(() => {
    const habits = []; for (const g of book.streaks) { const f = sheetAt(g.sheet), x = f && streakOf(f.c, g); if (!x) continue; const end = k => { let n = k; while (n - k < 3700 && x.at(n + 1) === x.at(k)) n++; return n; }, until = end(x.today);
      habits.push({ name: g.name || `${sheetName(f)}: ${habitName(f.c, g)}`, count: E.show(x.count), times: E.show(x.times), met: x.reached, streak: x.now, unit: unit(x.per, 2), until: E.nToIso(until), next: E.nToIso(end(until + 1)) }); }
    window.NestedApp.habits(JSON.stringify({ reminder: S.reminder || '', light: getComputedStyle(document.documentElement).colorScheme === 'light', habits }));
  }, 400);
}
if (window.NestedApp) {
  window.nestedBack = () => { if (dlg.open) { dlg.close(); return true; } if (edit) { stopEdit(true); return true; } return run('back'); };
  window.nestedStreaks = () => { if (book && streakTab) { if (dlg.open) dlg.close(); openTab(streakTab); } };
}

/* ---------- shortcuts ---------- */
let keys = new Map();
/* The keys being pressed, written the way the Shortcuts sheet writes them */
function pressed(e) {
  let k = e.key; if (/^(Control|Shift|Alt|Meta|AltGraph|Dead|Unidentified)$/.test(k) && !(e.altKey && /^(Key|Digit)/.test(e.code))) return null;
  if (/^Key[A-Z]$/.test(e.code) && (e.altKey || !/^[a-z]$/i.test(k))) k = e.code.slice(3); else if (e.altKey && /^Digit\d$/.test(e.code)) k = e.code.slice(5); k = k === ' ' ? 'Space' : k.replace(/^Arrow/, ''); if (k.length === 1) k = k.toUpperCase();
  const shift = e.shiftKey && (k.length > 1 || /[A-Z0-9]/.test(k)); return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (shift ? 'Shift+' : '') + k;
}
const action = e => { const p = pressed(e); return p && (keys.get(p) || (p === 'Ctrl+Shift+Z' && 'redo')); };
const anywhere = new Set(['menu', 'back', 'home', 'settings', 'help', 'search', 'preview', 'query']);
function run(a, typing) {
  const sheet = !st.file && !qOpen, cell = sheet && !locked(); if (typing && !anywhere.has(a) && !(st.file && (a === 'bold' || a === 'italic'))) return false;
  const pick = (r0, c0, r1, c1) => { sel = { r: r0, c: c0, r2: r1, c2: c1 }; paint(); }, R = Math.max(0, vis.length - 1), C = Math.max(0, ctx.cols.length - 1), guard = fn => { if (!sheet) return false; if (!cell) return refuse(), true; fn(); return true; };
  switch (a) {
    case 'menu': menu(); return true; case 'search': stopEdit(true); searchDialog(); return true;
    case 'back': if (!qOpen && !st.file && !st.path.length && tab() === book.tabs[0]) return false; goBack(); return true;
    case 'home': openTab(book.tabs[0]); trail = []; return true; case 'settings': if (locked() !== 'settings') openTab(book.tabs[1]); return true; case 'help': if (st.file !== 'help') openTab({ id: 'help' }); return true;
    case 'query': if (st.file) return false; openQuery(); return true; case 'preview': if (!st.file || st.file === 'help') return false; see(); return true;
    case 'bold': case 'italic': if (!st.file || seeing) return false; format(a[0]); return true;
    case 'previous_sheet': case 'next_sheet': if (!sheet || !holder()) return false; sibling(a[0] === 'p' ? -1 : 1); return true;
    case 'repeat': if (!sheet || !st.path.length) return false; repeatDialog(); return true;
    case 'open': if (!sheet) return false; openCell(); return true;
    case 'insert_template': return guard(insertTemplate); case 'new_text_file': return guard(newNote);
    case 'today': return guard(() => change(() => put(sel.r, sel.c, { d: E.todayIso() }))); case 'fill_down': return guard(fillDown);
    case 'copy_above': return guard(() => { if (sel.r) change(() => put(sel.r, sel.c, shifted(rowAt(sel.r - 1)?.cells[colAt(sel.c).id], 0, 0))); });
    case 'streaks': return guard(() => streakDialog()); case 'today_entry': return guard(todayEntry); case 'fill_next': return guard(fillNext);
    case 'undo': step(undo, redo); return true; case 'redo': step(redo, undo); return true;
    case 'select_all': if (!sheet) return false; pick(0, 0, R, C); return true; case 'select_row': if (!sheet) return false; pick(sel.r, 0, sel.r, C); return true; case 'select_column': if (!sheet) return false; pick(0, sel.c, R, sel.c); return true;
  }
}
addEventListener('keydown', e => {
  if (!book || !ctx || $('dlg').open || e.defaultPrevented || e.isComposing || edit) return; const a = action(e); if (!a) return;
  if (run(a, /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName))) e.preventDefault();
});
function clearCells() {
  if (locked() === 'streaks') { const g = goalAt(sel.r); if (g) { change(() => { book.streaks = book.streaks.filter(x => x.id !== g.id); }); undoToast('Stopped tracking. Your entries are still there.'); } return; }
  if (locked() === 'files') { const f = book.files.find(x => x.id === rowAt(sel.r)?.cells.f?.f); if (!f) return; const n = E.fileCells(book, f.id).length; change(() => E.dropFile(book, f.id)); return undoToast(`Deleted ${f.name}.md${n ? `. ${n} cell${n > 1 ? 's' : ''} that linked to it now just show${n > 1 ? '' : 's'} its name` : ''}.`); }
  if (locked()) return canEdit(sel.r, sel.c) ? write(sel.r, sel.c, String(spec(rowIx(sel.r))[1])) : refuse();
  const b = box(); let sheets = 0;
  change(() => { for (let r = b.r0; r <= Math.min(b.r1, vis.length - 1); r++) for (let c = b.c0; c <= Math.min(b.c1, ctx.cols.length - 1); c++) { const id = ctx.cols[c].id, cells = rowAt(r).cells; if (E.isSheet(cells[id])) sheets++; delete cells[id]; } });
  if (sheets) undoToast(sheets === 1 ? 'Deleted the sheet in that cell.' : `Deleted ${sheets} nested sheets.`);
}
const shifted = (v, dr, dc) => typeof v === 'string' && v[0] === '=' ? E.translate(v, dr, dc) : E.copyValue(v);
function fillDown() {
  const b = box(); let from = b.r0; if (b.r0 === b.r1) { if (!b.r0) return; from = b.r0 - 1; }
  change(() => { const at = rowIx(from), src = rowAt(from), to = []; for (let r = from + 1; r <= b.r1; r++) to.push(r); for (const r of to) for (let c = b.c0; c <= b.c1; c++) put(r, c, shifted(src?.cells[colAt(c).id], rowIx(r) - at, 0)); });
}
/* ---------- copy and paste: plain text outside, full cells (sheets included) inside ---------- */
const tsv = v => { const s = E.isBlank(v) ? '' : v instanceof E.Day ? E.nToIso(v.n) : typeof v === 'number' ? String(v) : E.show(v); return /[\t\n"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function copy(e, cut) {
  if (document.activeElement !== $('grid')) return; e.preventDefault(); const b = box(), cells = [], lines = [];
  for (let r = b.r0; r <= b.r1; r++) { const row = rowAt(r), l = []; cells.push({ at: rowIx(r), v: Array.from({ length: b.c1 - b.c0 + 1 }, (_, i) => colAt(b.c0 + i)).map(c => { l.push(tsv(row ? calc.value(ctx, row, c) : null)); const x = row?.cells[c.id], y = E.copyValue(x); if (E.isSheet(x) && !x.s.use && c.type === 'sheet') y.s.cols = [...structuredClone(c.tpl.cols), ...y.s.cols]; return y; }) }); lines.push(l.join('\t')); }
  clip = { text: lines.join('\n'), cells, c0: b.c0, cut }; e.clipboardData.setData('text/plain', clip.text); if (cut) clearCells();
}
addEventListener('copy', e => copy(e)); addEventListener('cut', e => copy(e, true));
function parseTsv(t) { const rows = [[]]; let i = 0, s = '', qd = false; t = t.replace(/\r\n?/g, '\n').replace(/\n$/, ''); for (; i < t.length; i++) { const c = t[i]; if (qd) { if (c === '"') { if (t[i + 1] === '"') { s += c; i++; } else qd = false; } else s += c; } else if (c === '"' && s === '') qd = true; else if (c === '\t') { rows.at(-1).push(s); s = ''; } else if (c === '\n') { rows.at(-1).push(s); s = ''; rows.push([]); } else s += c; } rows.at(-1).push(s); return rows; }
addEventListener('paste', e => {
  if (document.activeElement !== $('grid')) return; e.preventDefault(); if (locked()) return write(sel.r, sel.c, e.clipboardData.getData('text/plain')); const text = e.clipboardData.getData('text/plain'), b = box(), own = clip && clip.text === text.replace(/\r\n?/g, '\n') ? clip : null; if (!text && !own) return;
  const src = own ? own.cells : parseTsv(text).map(v => ({ v })); const H = src.length, W = Math.max(...src.map(r => r.v.length)), tall = Math.max(H, Math.floor((b.r1 - b.r0 + 1) / H) * H), wide = Math.max(W, Math.floor((b.c1 - b.c0 + 1) / W) * W);
  const targets = []; for (let r = 0; r < tall; r++) targets.push(rowIx(b.r0 + r));
  change(() => {
    makeCols(b.c0 + wide - 1);
    targets.forEach((i, r) => { while (ctx.sheet.rows.length <= i) ctx.sheet.rows.push(E.newRow()); const s = src[r % H]; for (let c = 0; c < wide; c++) { const col = ctx.cols[b.c0 + c]; if (!col) break; let v = s.v[c % W]; v = own ? (own.cut ? E.copyValue(v) : shifted(v, i - s.at, b.c0 + c - (c % W) - own.c0)) : E.parseInput(v ?? '', col.type === 'sheet' || col.type === 'formula' ? 'any' : col.type); const cur = ctx.sheet.rows[i].cells[col.id]; if (!own && (E.isSheet(cur) || cur?.f)) { const t = String(s.v[c % W] ?? '').trim(); v = t ? { ...cur, t } : cur; } if (own && E.isSheet(v) && !v.s.use && col.type === 'sheet') E.absorb(v.s, col.tpl); if (v === undefined) delete ctx.sheet.rows[i].cells[col.id]; else ctx.sheet.rows[i].cells[col.id] = v; } });
  });
  if (!own || !ctx.sheet.view?.sort) sel = { r: b.r0, c: b.c0, r2: b.r0 + tall - 1, c2: b.c0 + wide - 1 }; clampSel(); paint();
});

/* ---------- dialogs ---------- */
const dlg = $('dlg');
let dlgNo = 0;
function dialog(html, onAct, look = '') { dlgNo++; stopEdit(true); tapKey = ''; dlg.className = look; dlg.onkeydown = null; dlg.innerHTML = `<form method="dialog">${html}</form>`; dlg.onsubmit = e => { e.preventDefault(); const a = e.submitter?.value; if (a === 'close') return dlg.close(); const n = dlgNo; if (onAct(a, dlg) !== false && n === dlgNo) dlg.close(); }; if (!dlg.open) dlg.showModal(); }
dlg.onclick = e => { if (e.target === dlg) { const b = dlg.getBoundingClientRect(); if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) dlg.close(); } };
dlg.onclose = () => { if (st.file) { if (!seeing) $('md').focus(); } else if (!qOpen) $('grid').focus({ preventScroll: true }); };
const TYPES = [['any', 'Anything'], ['text', 'Text'], ['number', 'Number'], ['date', 'Date'], ['check', 'Checkbox'], ['formula', 'Formula'], ['sheet', 'Sheet (a table in every cell)']];
function colDialog(col, index = ctx.cols.length) {
  if (locked()) return dlg.close(), refuse();
  const h = holder(), tpl = ctx.tpl, who = ctx.sheet.use ? `sheet using the ${E.templateList(book).find(x => x.T === tpl)?.name || ''} template` : h ? h.col.name + ' sheet' : '', tl = E.templateList(book).filter(x => x.T !== ctx.sheet), isTpl = !!(col && tpl?.cols.includes(col)), i = col ? ctx.cols.indexOf(col) : -1;
  const btn = (v, t, off) => `<button class="btn" value="${v}" ${off ? 'disabled' : ''}>${t}</button>`, view = ctx.sheet.view || {}, mine = (view.filters || []).filter(f => f.col === col?.id), cond = mine.find(f => f.op !== 'hide') || { op: 'has', v: '' };
  let hid = []; try { hid = JSON.parse(mine.find(f => f.op === 'hide').v); } catch (e) {}
  const vals = new Map(); if (col) for (const r of ctx.sheet.rows) if (E.rowUsed(r)) { const v = calc.value(ctx, r, col); if (!(v && v.ctx && !v.t)) vals.set(E.show(v), (vals.get(E.show(v)) || 0) + 1); }
  const list = [...vals].slice(0, 300);
  dialog(`<h2>${col && !col.auto ? esc(col.name) : 'Column ' + E.colName(col ? i : index)}</h2>
    ${col ? `<div class="row top">${btn('asc', 'Sort A to Z ↑')}${btn('desc', 'Sort Z to A ↓')}${view.sort?.col === col.id ? btn('nosort', 'Clear sort') : ''}</div>
    <h3>Filter</h3>${list.length ? `<div class="vals"><label class="o"><input type="checkbox" id="va" ${hid.length ? '' : 'checked'}>Select all</label>${list.map(([v, n], k) => `<label class="o"><input type="checkbox" data-val="${k}" ${hid.includes(v) ? '' : 'checked'}><span>${esc(v || '(Blanks)')}</span><small>${n}</small></label>`).join('')}</div>` : ''}
    <div class="f"><select id="fo" aria-label="Condition">${E.OPLIST.map(([v, t]) => `<option value="${v}" ${v === cond.op ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select><input id="fv" value="${esc(cond.v)}" placeholder="any value" aria-label="Value" autocomplete="off"></div>` : ''}
    ${col ? `<details ${col.auto ? 'open' : ''}><summary>Column settings</summary>` : ''}
    <label>Name<input id="cn" value="${esc(col && !col.auto ? col.name : '')}" placeholder="${E.colName(col ? i : index)}" autocomplete="off" maxlength="200"></label>
    <label>Holds<select id="ct">${[...TYPES, ...tl.map(x => ['tpl:' + x.T.id, 'Sheets from template: ' + x.name])].map(([v, t]) => `<option value="${esc(v)}" ${(col?.use && tl.some(x => x.T.id === col.use) ? 'tpl:' + col.use : col?.type || 'any') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
    <label id="cfl">Formula for every row<input id="cf" value="${esc(col?.formula || '')}" placeholder="=[Sets]*[Reps]" autocomplete="off" spellcheck="false"></label>
    <label id="cpl">Name new entries<input id="cp" value="${esc(col?.fill || '')}" placeholder="{Date:DD-MM-YY}.md" autocomplete="off" spellcheck="false" maxlength="200"></label>
    ${tpl && !isTpl && (st.path.length > 1 || ctx.sheet.use) ? `<label class="o"><input type="radio" name="sc" value="all" ${!col || col.auto ? 'checked' : ''}>In every ${esc(who)}</label><label class="o"><input type="radio" name="sc" value="one" ${col && !col.auto ? 'checked' : ''}>Only in this sheet</label>` : isTpl ? `<p>Every ${esc(who)} has this column, so changes here apply to all of them.</p>` : ''}
    ${col ? `<div class="row">${btn('ins', 'Insert column before')}${btn('left', 'Move left', !canMove(col, -1, tpl))}${btn('right', 'Move right', !canMove(col, 1, tpl))}${btn('del', 'Delete column')}</div></details>` : ''}
    <div class="row"><button class="btn hot" value="ok" id="cok">Done</button><button class="btn" value="close">Cancel</button></div>`, act => {
    if (act === 'asc' || act === 'desc') return void change(() => { (ctx.sheet.view ||= { filters: [] }).sort = { col: col.id, dir: act === 'asc' ? 1 : -1 }; });
    if (act === 'nosort') return void change(() => { delete ctx.sheet.view.sort; });
    if (act === 'ins') return void change(() => E.restructure(book, () => { const l = isTpl ? tpl.cols : ctx.sheet.cols; l.splice(l.indexOf(col), 0, E.autoCol(ctx.cols, i)); }));
    if (act === 'left' || act === 'right') return void change(() => E.restructure(book, () => { const l = isTpl ? tpl.cols : ctx.sheet.cols, k = l.indexOf(col), d = act === 'left' ? -1 : 1; l.splice(k, 1); l.splice(k + d, 0, col); }));
    if (act === 'del') { change(() => E.restructure(book, () => { const l = isTpl ? tpl.cols : ctx.sheet.cols; E.walk(book, (s, t) => { if (E.colsOf(s, t).includes(col)) for (const r of s.rows) delete r.cells[col.id]; }); l.splice(l.indexOf(col), 1); })); return void undoToast(`Deleted ${col.name}${isTpl ? ' from every ' + who : ''}.`); }
    const typed = $('cn').value.replace(/[[\]]/g, '').trim(), name = typed || (col ? col.name : E.colName(index)), pick = $('ct').value, T = tl.find(x => 'tpl:' + x.T.id === pick)?.T, type = T ? 'sheet' : pick, sc = dlg.querySelector('[name=sc]:checked')?.value; let f = $('cf').value.trim();
    if (ctx.cols.some(c => c !== col && E.same(c.name, name)) || (tpl && !col && sc === 'all' && ctx.sheet.cols.some(c => E.same(c.name, name)))) { toast('There is already a column called ' + name + '.'); $('cn').focus(); return false; }
    if (type === 'formula') { if (f && f[0] !== '=') f = '=' + f; try { if (f) E.parse(f); } catch (e) { toast(e.why || 'That formula has a mistake'); $('cf').focus(); return false; } }
    const pat = $('cpl').hidden ? '' : $('cp').value.trim(), miss = [...pat.matchAll(/\{([^{}:]+)(?::[^{}]+)?\}/g)].map(m => m[1].trim()).find(n => !/^(#|today|sheet)$/i.test(n) && !ctx.cols.some(c => c !== col && E.same(c.name, n))); if (miss) { toast(`There is no other column called ${miss} in this sheet.`); $('cp').focus(); return false; }
    const hide = col ? [...new Set([...(list.length < vals.size ? hid : []), ...[...dlg.querySelectorAll('[data-val]:not(:checked)')].map(x => list[+x.dataset.val][0])])] : [];
    change(() => {
      if (col) { const fs = [...(view.filters || []).filter(f => f.col !== col.id)], op = $('fo').value, v = $('fv').value.trim(); if (hide.length) fs.push({ col: col.id, op: 'hide', v: JSON.stringify(hide) }); if (op === 'blank' || op === 'full' || v) fs.push({ col: col.id, op, v }); if (fs.length || ctx.sheet.view) (ctx.sheet.view ||= {}).filters = fs; }
      let c = col; if (!c) { c = E.newCol(name, type); if (!typed) c.auto = true; if (sc !== 'all') makeCols(index - 1); if (type === 'formula') c.formula = f; if (T) c.use = T.id; E.restructure(book, () => { const to = sc === 'all' ? tpl : ctx.sheet; to.cols.push(c); if (typed) for (const s of E.usersOf(book, to)) E.absorb(s, to); }); }
      else {
        if (c.name !== name) E.renameCol(book, c, name); if (typed) delete c.auto; if (c.type !== type) E.restructure(book, () => E.setType(book, c, type)); if (type === 'formula') c.formula = f; if (T && c.use !== T.id) E.restructure(book, () => E.linkCol(book, c, T)); if (!T && type === 'sheet') delete c.use;
        if (sc === 'all' && !isTpl) E.restructure(book, () => { ctx.sheet.cols.splice(ctx.sheet.cols.indexOf(c), 1); tpl.cols.push(c); for (const s of E.usersOf(book, tpl)) E.absorb(s, tpl); });
      }
      if (pat) c.fill = pat; else delete c.fill;
      sel.c = sel.c2 = 0; requestAnimationFrame(() => { const k = ctx.cols.findIndex(x => x.id === c.id); if (k >= 0) { select(sel.r, k); after(); } });
    });
  });
  const sync = () => { $('cfl').hidden = $('ct').value !== 'formula'; $('cpl').hidden = ['formula', 'number', 'check', 'date'].includes($('ct').value); }; $('ct').onchange = sync; sync(); if (!col || col.auto) $('cn').focus();
  if (col) { const all = $('va'), each = [...dlg.querySelectorAll('[data-val]')], fv = () => { $('fv').hidden = ['blank', 'full'].includes($('fo').value); }; if (all) { all.onchange = () => each.forEach(x => { x.checked = all.checked; }); each.forEach(x => { x.onchange = () => { all.checked = each.every(y => y.checked); }; }); } $('fo').onchange = fv; fv(); }
  dlg.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && $('cok')) { e.preventDefault(); $('cok').click(); } };
}
const canMove = (col, d, tpl) => { const l = tpl?.cols.includes(col) ? tpl.cols : ctx.sheet.cols, k = l.indexOf(col) + d; return k >= 0 && k < l.length; };
function rowDialog() {
  if (locked()) return dlg.close(), refuse();
  const b = box(), n = b.r1 - b.r0 + 1, at = rowIx(b.r0), many = n > 1 ? n + ' rows' : 'row', real = Math.max(0, Math.min(b.r1, vis.length - 1) - b.r0 + 1);
  dialog(`<h2>${n > 1 ? n + ' rows selected' : 'Row ' + (at + 1)}</h2><div class="menu"><button value="dup" ${real ? '' : 'disabled'}>Duplicate, with any nested sheets</button><button value="above">Insert ${many} above</button><button value="below">Insert ${many} below</button><button value="del" ${real ? '' : 'disabled'}>Delete ${many}</button><button value="close">Cancel</button></div>`, act => {
    const ids = []; for (let r = b.r0; r < b.r0 + real; r++) ids.push(rowIx(r)); const S = ctx.sheet, last = rowIx(b.r1);
    const insert = (i, list) => { while (S.rows.length < i) S.rows.push(E.newRow()); S.rows.splice(i, 0, ...list); E.moved(book, S, 'r', i, list.length); };
    if (act === 'dup') { const to = Math.max(...ids) + 1; change(() => { const src = ids.map(i => [i, S.rows[i]]), copies = src.map(([, r]) => E.copyRow(r)); insert(to, copies); src.forEach(([i, r], k) => { for (const id in r.cells) { const v = r.cells[id]; if (typeof v === 'string' && v[0] === '=') copies[k].cells[id] = E.translate(v, to + k - i, 0); } }); requestAnimationFrame(() => { const v = vis.indexOf(to); if (v >= 0) { select(v, sel.c); after(); } }); }); }
    if (act === 'above') change(() => insert(at, Array.from({ length: n }, () => E.newRow()))); if (act === 'below') change(() => insert(last + 1, Array.from({ length: n }, () => E.newRow())));
    if (act === 'del') { change(() => { for (const i of ids.sort((x, y) => y - x)) { S.rows.splice(i, 1); E.moved(book, S, 'r', i, -1); } }); undoToast(`Deleted ${real} row${real > 1 ? 's' : ''}.`); }
  });
}
function menu() {
  const h = holder(), col = colAt(sel.c), raw = rowAt(sel.r)?.cells[col.id], own = h && !st.file && (st.path.length > 1 || ctx.sheet.use) && ctx.sheet.cols.length, tt = tab() === book.tabs[2] && st.path.length < 2, cell = !qOpen && !st.file && !locked(), aim = cell ? target() : null, uses = aim && E.templateList(book).find(x => x.T.id === aim.sheet.use);
  const K = new Map([...keys].map(([k, a]) => [a, k])), b = (v, t, k) => `<button value="${v}"><span>${esc(t)}</span><small>${esc(K.get(k) || '')}</small></button>`, part = (t, h) => h ? `<h3>${t}</h3>${h}` : '';
  const many = Math.abs(sel.r2 - sel.r) > 0;
  dialog(part('Go to', (h || qOpen || st.file || tab() !== book.tabs[0] ? b('home', 'Home', 'home') : '') + b('find', 'Search everything', 'search') + (st.file ? '' : b('query', qOpen ? 'Close query' : 'Query this sheet', 'query')))
    + (cell && Series.daily(book, ctx) ? part('Track', b('tdy', 'Today\'s entry', 'today_entry') + b('strk', 'Streaks', 'streaks')) : '')
    + (cell ? part('Selected cell', b('nest', E.isSheet(raw) ? 'Open its sheet' : raw?.f ? 'Open its text file' : 'Insert a sheet', 'open') + (raw?.f ? '' : b('instpl', E.isSheet(raw) ? 'Apply a template' : 'Insert a template', 'insert_template')) + (raw?.f || E.isSheet(raw) ? '' : b('note', 'Insert a text file', 'new_text_file')))
      + part('Rows and columns', b('row', many ? 'Edit selected rows' : 'Edit row') + b('col', `Edit column${col.ghost || col.auto ? '' : ' ' + col.name}`)) : '')
    + part('Templates', (aim && !tt ? b('mktpl', 'Create template from ' + aim.name) : '') + (uses ? b('edtpl', 'Edit template: ' + uses.name) : '') + (own ? b('adopt', ctx.sheet.use ? 'Add these extra columns to the template' : `Use this layout for every ${h.col.name} cell`) : '') + b('tpls', 'All templates'))
    + part('App', b('settings', 'Settings', 'settings') + b('keys', 'Shortcuts') + b('files', 'Text files') + b('goals', 'All streaks') + b('file', 'Import, export and backup') + b('help', 'Help', 'help') + (window.NestedApp ? b('server', 'Home server') : '') + (window.homeServer ? b('logout', 'Log out') : ''))
    + `<p>${esc(status)}</p>`, act => {
    const to = { home: 0, settings: 1, tpls: 2, keys: 3 }[act]; if (to !== undefined) { openTab(book.tabs[to]); if (!to) trail = []; } if (act === 'files') openTab(fileTab); if (act === 'goals') openTab(streakTab); if (act === 'help') openTab({ id: 'help' });
    if (act === 'query') openQuery(); if (act === 'edtpl') jumpTo(() => goTo([{ row: uses.row.id, col: uses.col.id }], null, book.tabs[2])); if (act === 'nest') openCell(); if (act === 'note') newNote(); if (act === 'adopt') adopt(h);
    if (act === 'tdy') todayEntry();
    const next = { strk: () => streakDialog(), mktpl: () => templateDialog(aim), instpl: insertTemplate, find: searchDialog, col: () => colDialog(ctx.cols[sel.c] || null, sel.c), row: rowDialog, file: fileDialog, logout: logOutDialog, server: () => { if (!timer) window.NestedApp.server(); else setTimeout(() => window.NestedApp.server(), 1000); } }[act]; if (next) next();
  }, 'side');
}
function logOutDialog() {
  const done = status === 'Synced'; dialog(`<h2>Log out</h2><p>${done ? 'This removes the copy of your sheets from this device. Everything stays on the server.' : 'Some changes on this device have not reached the server yet. Logging out now deletes them.'}</p><div class="row"><button class="btn hot" value="go">${done ? 'Log out' : 'Log out and lose them'}</button><button class="btn" value="close">Cancel</button></div>`, () => { clearTimeout(timer); timer = 0; cloud?.stop(); db?.close(); db = null; window.homeServer.logOut().catch(() => toast('Could not reach the server, so you are still logged in. Reload and try again.')); });
}
function adopt(h) {
  const n = ctx.sheet.cols.length, S0 = ctx.sheet; if (S0.use) { change(() => E.restructure(book, () => E.shareCols(book, ctx.tpl, S0))); return undoToast(`Added ${n} column${n > 1 ? 's' : ''} to the template.`); }
  change(() => E.restructure(book, () => h.col.type === 'sheet' ? E.shareCols(book, h.col.tpl, S0) : E.setType(book, h.col, 'sheet', S0))); undoToast(`Every ${h.col.name} sheet now has these columns.`);
}
/* The sheet a template would come from: the one in the selected cell, or else the one we're in */
function target() {
  const col = colAt(sel.c), row = rowAt(sel.r), v = row?.cells[col.id]; if (E.isSheet(v)) return { sheet: v.s, col, c: calc.child(ctx, row, col), name: v.t || E.label(calc, ctx, row) };
  const h = holder(); return h ? { sheet: ctx.sheet, col: h.col, c: ctx, name: h.row.cells[h.col.id].t || E.label(calc, h.ctx, h.row) } : null;
}
function templateDialog(a) {
  const group = a.col.type === 'sheet' && !a.col.auto, n = E.sheetsIn(book, a.col).length, rows = E.used(a.c); let nm = group ? a.col.name : a.name;
  dialog(`<h2>Create template</h2><label>Name<input id="tn" value="${esc(nm)}" maxlength="80" autocomplete="off"></label>
    ${a.c.cols.some(c => !c.auto) ? `<p>Columns: ${esc(a.c.cols.filter(c => !c.auto).map(c => c.name).join(', '))}</p>` : ''}
    ${group ? `<label class="o"><input type="checkbox" id="te" checked>Use it for every ${esc(a.col.name)} sheet (${n})</label>` : ''}
    ${rows ? `<label class="o"><input type="checkbox" id="tr" checked>Include what is in its cells (${rows} row${rows > 1 ? 's' : ''})</label>` : ''}
    <div class="row"><button class="btn hot" value="ok">Create</button><button class="btn" value="close">Cancel</button></div>`, () => {
    const name = $('tn').value.replace(/\//g, ' ').trim(); if (!name || E.templateList(book).some(x => E.same(x.name, name))) { toast(name ? 'There is already a template called ' + name + '.' : 'Give the template a name.'); $('tn').focus(); return false; }
    const o = { every: !!$('te')?.checked, rows: !!$('tr')?.checked }; change(() => E.restructure(book, () => E.createTemplate(book, name, a.sheet, a.c.tpl, a.col, o))); undoToast(`Created the ${name} template. Changes to it reach every sheet that uses it.`);
  }); $('tn').select();
}
/* Repeat: earlier rows of this sheet, or everything from an earlier sheet in the same column */
function repeatDialog() {
  const rows = E.repeats(calc, ctx), s = siblings(), whole = !ctx.tpl || st.path.length < 2 ? [] : s.list.filter(r => r !== s.h.row && E.used(calc.child(s.h.ctx, r, s.h.col))).reverse().slice(0, 6), empty = !E.used(ctx);
  const title = r => { const c = s.h.ctx; return c.cols.map(k => calc.value(c, r, k)).filter((v, i) => !E.isBlank(v) && !(v.ctx && !v.t) && c.cols[i].type !== 'formula').map(E.show).slice(0, 3).join(' · ') || E.label(calc, c, r); };
  const A = rows.map((x, i) => `<button value="r${i}">${esc(x.title)}${x.note ? `<small>${esc(x.note)}</small>` : ''}</button>`).join(''), B = whole.map((r, i) => `<button value="w${i}">${esc(title(r))}<small>${esc(E.gist(calc, calc.child(s.h.ctx, r, s.h.col)))}</small></button>`).join('');
  const one = A ? `<h3>One row</h3><div class="hits">${A}</div>` : '', all = B ? `<h3>Everything from</h3><div class="hits">${B}</div>` : '';
  const day = Series.daily(book, ctx) && Series.todayRow(book, ctx) < 0, last = ctx.sheet.rows[Series.lastUsed(ctx)], lastDay = last && Series.dateIn(book, ctx, last), nextDay = lastDay && Series.addDays(lastDay, 1), opts = (k, words) => { const i = E.SETTINGS.findIndex(x => x[0] === k); return `<select data-set="${i}">${E.SETTINGS[i][2].map((v, j) => `<option value="${v}" ${S[k] === v ? 'selected' : ''}>${words[j]}</option>`).join('')}</select>`; }, words = iso => E.show(new E.Day(Date.parse(iso) / 864e5));
  const fresh = lastDay ? `<h3>New entry</h3><div class="hits">${day ? `<button value="t">Today<small>${words(E.todayIso())}</small></button>` : ''}${nextDay !== E.todayIso() ? `<button value="n">Next day<small>${words(nextDay)}</small></button>` : ''}</div>` : '', tune = `<details><summary>Options</summary><label>Dates in a repeated row${opts('repeat_dates', ['Today', 'The day after the last entry', 'Leave as they are'])}</label><label>New text files start with${opts('new_files', ['The last one\'s headings', 'Its headings and tasks, unticked', 'Nothing', 'A full copy'])}</label></details>`;
  dialog(`<h2>Repeat</h2>${fresh}${empty ? all + one : one + all}${A || B ? '' : '<p>There is nothing to repeat yet. Add an entry first.</p>'}${A ? tune : ''}<div class="row"><button class="btn" value="close">Cancel</button></div>`, act => {
    if (act === 't' || act === 'n') { showRow(addEntry(act === 't' ? E.todayIso() : nextDay)); return undoToast('Added an entry.'); }
    const R = E.readSettings(book), iso = { today: E.todayIso(), next: nextDay || E.todayIso(), same: null }[R.repeat_dates];
    const i = +act.slice(1), S = ctx.sheet; let first; while (S.rows.length && !E.rowUsed(S.rows.at(-1))) S.rows.pop();
    if (act[0] === 'r') change(() => { const src = rows[i].row; first = E.repeatRow(ctx.cols, src, S.rows.indexOf(src), S.rows.length); for (const c of ctx.cols) if (src.cells[c.id]?.d) first.cells[c.id] = { d: iso || src.cells[c.id].d }; else if (c.type === 'date' && !src.cells[c.id]) delete first.cells[c.id]; Series.moveOn(book, first, iso, { files: R.new_files }); S.rows.push(first); });
    else change(() => {
      const src = whole[i].cells[s.h.col.id].s, map = calc.child(s.h.ctx, whole[i], s.h.col).cols.map(c => { let to = ctx.cols.find(k => k === c) || ctx.cols.find(k => E.same(k.name, c.name)); if (!to) { to = { ...structuredClone(c), id: E.uid() }; S.cols.push(to); if (ctx.cols !== S.cols) ctx.cols.push(to); } return [c.id, to.id]; });
      src.rows.filter(E.rowUsed).forEach(r => { const x = E.copyRow(r), cells = {}; for (const [a, b] of map) if (a in x.cells) cells[b] = x.cells[a]; x.cells = cells; add(x, src.rows.indexOf(r)); });
      function add(r, from) { const n = E.repeatRow(ctx.cols, r, from, S.rows.length); first ||= n; S.rows.push(n); }
    });
    requestAnimationFrame(() => { const v = vis.findIndex(k => ctx.sheet.rows[k] === first); if (v >= 0) { select(v, 0); after(); } }); undoToast(act[0] === 'r' ? 'Repeated ' + rows[i].title + '.' : 'Copied every row.');
  });
  for (const x of dlg.querySelectorAll('[data-set]')) x.onchange = () => { const b = book.tabs[1].sheet.rows[+x.dataset.set]; change(() => { b.cells.v = x.value; }); };
  dlg.querySelector('.hits button')?.focus();
}
function jump(t, steps) { const from = here(), last = steps.at(-1); goTo(steps.slice(0, -1).map(x => ({ row: x.row.id, col: x.col.id })), null, t); const r = vis.findIndex(i => ctx.sheet.rows[i].id === last.row.id); if (r < 0) toast('That row is hidden by the filter on this sheet.'); select(Math.max(0, r), Math.max(0, ctx.cols.findIndex(c => c.id === last.col?.id))); after(); trail.push({ from, at: spot() }); }
function searchDialog() {
  let hits = []; dialog(`<h2>Search every level</h2><input id="sq" type="search" placeholder="Bench press" aria-label="Search for" style="width:100%" autocomplete="off"><div class="hits" id="hits"></div><div class="row"><button class="btn" value="close">Close</button></div>`, a => { const h = hits[+a]; if (h) { dlg.close(); jump(h.tab, h.trail); if (h.file) openFile(h.file); } });
  $('sq').oninput = () => { hits = E.search(calc, book, $('sq').value); $('hits').innerHTML = $('sq').value.trim() ? hits.map((h, i) => `<button value="${i}">${esc(h.text)}<small>${esc([...h.where, h.col].join(' › '))}</small></button>`).join('') + (hits.length ? hits.length === 200 ? '<p>Showing the first 200 matches.</p>' : '' : '<p>No matches.</p>') : ''; };
  dlg.onkeydown = e => { if (e.key === 'Enter' && e.target.id === 'sq') { e.preventDefault(); dlg.querySelector('#hits button')?.click(); } }; $('sq').focus();
}
function fileDialog() {
  dialog(`<h2>Files and backup</h2><div class="menu"><button value="zip">Download everything as a folder (.zip)</button>${window.NestedApp ? '' : '<button value="dir">Open a folder</button>'}<button value="import">Open a .zip, a backup or a text file</button><button value="export">Export an exact backup (.json)</button><button value="csv">Export this sheet as CSV</button><button value="blank">Start a blank spreadsheet</button><button value="gym">Load the gym example</button><button value="close">Close</button></div><p style="margin:14px 0 0">The folder holds one .csv for each sheet and one .md for each text file, so you can read it without this app. ${window.homeServer ? 'Your live data is on your server, which also keeps this same folder up to date in data/sheets. Each device you use has a copy.' : cloud ? 'Your live data is kept online in your Claude account, private to you, with a copy on each device you use.' : 'Your live data is only in this browser on this device. Clearing browser data deletes it, so download a copy now and then.'}</p>`, act => {
    if (act === 'zip') { saveFile(); save('nested-spreadsheet-' + E.todayIso() + '.zip', Folder.zip(Folder.toFiles(book), 'Nested spreadsheet')); }
    if (act === 'dir') $('pickdir').click();
    if (act === 'export') { saveFile(); save('nested-spreadsheet-' + E.todayIso() + '.json', JSON.stringify(book)); }
    if (act === 'csv') save(fname($('crumbs').querySelector('h1').textContent) + '.csv', csv(ctx.cols.some(c => !c.auto) ? ctx.cols.map(c => c.auto ? '' : c.name) : null, vis.map(i => ctx.cols.map(c => calc.value(ctx, ctx.sheet.rows[i], c)))));
    if (act === 'import') $('pick').click();
    if (act === 'blank' || act === 'gym') { leaveFile(); change(() => { book = E.keepSettings(act === 'blank' ? E.blankBook() : E.sample(), book); st = { tab: '', path: [] }; sel = { r: 0, c: 0, r2: 0, c2: 0 }; q = null; qOpen = false; }); undoToast('Replaced your spreadsheet.'); }
  });
}
const fname = s => s.replace(/[^\w -]+/g, '').trim() || 'sheet';
const csv = (names, rows) => (names ? [names, ...rows] : rows).map(r => r.map(v => { let s = typeof v === 'number' ? String(v) : v instanceof E.Day ? E.nToIso(v.n) : E.show(v); if (typeof v === 'string' && /^[=+@-]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
let down; const getDown = () => down ||= window.claude?.use ? window.claude.use('downloads').catch(() => null) : Promise.resolve(null);
async function save(filename, data) {
  if (window.NestedApp) { const r = new FileReader(); r.onload = () => window.NestedApp.save(filename, r.result.slice(r.result.indexOf(',') + 1)); r.readAsDataURL(new Blob([data])); return; }
  if (!window.claude) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return; }
  const d = await Promise.race([getDown(), new Promise(r => setTimeout(r, 4000, null))]);
  if (d) try { await d.save({ filename, data }); return toast('Exported ' + filename + '.'); } catch (e) { if (e.code === 'declined') return; if (e.code === 'rate_limited') return toast('Another export is still open. Try again in a moment.'); }
  if (typeof data !== 'string') return toast("Files can't be saved from this view. Open the app in a browser, or export the exact backup to copy it as text.");
  dialog(`<h2>Copy your export</h2><p>Files can't be saved from this view. Copy the text and keep it in a file called ${esc(filename)}.</p><textarea id="ex" rows="8" readonly></textarea><div class="row"><button class="btn hot" value="copy">Copy</button><button class="btn" value="close">Close</button></div>`, () => { navigator.clipboard.writeText(data).then(() => toast('Copied.'), () => { $('ex').select(); toast('Press Ctrl+C to copy.'); }); return false; }); $('ex').value = data;
}
function replaceBook(b, what) { leaveFile(); change(() => { book = b; st = { tab: '', path: [] }; sel = { r: 0, c: 0, r2: 0, c2: 0 }; q = null; qOpen = false; }); $('grid').scrollTo(0, 0); undoToast('Opened ' + what + '.'); }
$('pick').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    if (/\.(md|markdown|txt)$/i.test(f.name)) { const text = (await f.text()).replace(/\r\n?/g, '\n'); if (locked() || st.file) { leaveFile(); let g; change(() => { g = E.newFile(book, f.name.replace(/\.\w+$/, ''), text); }); return openFile(g.id); } const cur = rowAt(sel.r)?.cells[colAt(sel.c).id]; if (cur !== undefined) return toast('Select an empty cell first, then open the text file.'); return openFile(linkFile(sel.r, sel.c, f.name, text).id); }
    replaceBook(/\.zip$/i.test(f.name) ? Folder.fromFiles(await Folder.unzip(await f.arrayBuffer())) : E.clean(JSON.parse(await f.text())), f.name);
  } catch (x) { toast(x instanceof SyntaxError ? 'That file is not a backup from this app.' : x.message); }
};
$('pickdir').onchange = async e => {
  const all = [...e.target.files].filter(f => Folder.wanted(f.webkitRelativePath || f.name)), m = new Map(); try { for (const f of all) m.set(f.webkitRelativePath || f.name, await f.text()); e.target.value = ''; replaceBook(Folder.fromFiles(m), 'the folder'); } catch (x) { toast(x.message); }
};
/* ---------- filters, shared by the sheet and the query view ---------- */
const filterRow = (f, i, fields, id) => `<div class="f" data-f="${i}"><select data-k="col" id="${id}c${i}" aria-label="Column">${fields.map(c => `<option value="${esc(c.k)}" ${c.k === f.col ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select><select data-k="op" id="${id}o${i}" aria-label="Condition">${E.OPLIST.map(([v, t]) => `<option value="${v}" ${v === f.op ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${f.op === 'blank' || f.op === 'full' ? '' : `<input data-k="v" id="${id}v${i}" value="${esc(f.v)}" aria-label="Value" autocomplete="off" placeholder="${f.op === 'last' ? '7' : 'value'}">`}<button class="btn" data-x="${i}" aria-label="Remove this filter">Remove</button></div>`;
const onFilter = (el, get, run, first) => {
  el.addEventListener('input', e => { const i = e.target.closest('[data-f]')?.dataset.f, k = e.target.dataset.k; if (i === undefined || !k) return; run(() => { get()[i][k] = e.target.value; }, k); });
  el.addEventListener('click', e => { const d = e.target.closest('button')?.dataset; if (!d) return; if (d.more) run(() => get().push({ col: first(), op: 'has', v: '' }), 'add'); if (d.x) run(() => get().splice(+d.x, 1), 'del'); });
};

/* ---------- query view ---------- */
let result = null;
function openQuery() { stopEdit(true); qOpen = !qOpen; if (qOpen && (!q || q.root !== ctx.sheet.id)) { const lv = E.levels(calc, ctx); q = { root: ctx.sheet.id, level: lv.filter(l => l.length === 1).map(l => [E.query(calc, ctx, { level: l }).total, l]).sort((a, b) => b[0] - a[0])[0]?.[1] || [], filters: [], group: '', of: '', how: 'sum', sort: null }; } redraw(); }
function drawQuery(keep) {
  const v = $('queryview'), lv = E.levels(calc, ctx), nm = st.path.length ? holder().col.name : tab().name; if (!lv.some(l => l.join('\0') === q.level.join('\0'))) q.level = [];
  result = E.query(calc, ctx, q, nm); const F = result.fields.map(c => ({ k: c.key, name: c.name }));
  const opt = (l, s, none) => (none ? `<option value="">${none}</option>` : '') + l.map(c => `<option value="${esc(c.k)}" ${c.k === s ? 'selected' : ''}>${esc(c.name)}</option>`).join('');
  if (!keep) v.innerHTML = `<h2>Query ${esc(nm)}</h2><div class="qf" id="qf"><div class="f"><span>Look at</span><select id="ql" aria-label="Level">${lv.map((l, i) => `<option value="${i}" ${l.join('\0') === q.level.join('\0') ? 'selected' : ''}>${esc(l.length ? 'Every row in ' + l.join(' › ') : 'Rows in ' + nm)}</option>`).join('')}</select></div>
    ${q.filters.map((f, i) => filterRow(f, i, F, 'q')).join('')}
    <div class="f"><span>Group by</span><select id="qg" aria-label="Group by">${opt(F, q.group, 'No grouping')}</select>${q.group ? `<select id="qh" aria-label="Summary">${[['sum', 'Total'], ['avg', 'Average'], ['max', 'Highest'], ['min', 'Lowest'], ['count', 'Count filled']].map(([a, b]) => `<option value="${a}" ${a === q.how ? 'selected' : ''}>${b}</option>`).join('')}</select><select id="qo" aria-label="Of column">${opt(F, q.of, 'of column…')}</select>` : ''}</div>
    <div class="f"><button class="btn" data-more="1">Add a filter</button><button class="btn" id="qx">Export CSV</button><button class="btn" id="qc">Back to sheet</button></div></div><div id="qr"></div>`;
  const { cols, rows, total } = result, num = cols.map((c, i) => { const l = rows.slice(0, 50).map(r => r.vals[i]).filter(x => !E.isBlank(x)); return l.length && l.every(x => typeof x === 'number'); });
  $('qr').innerHTML = `<p class="count">${q.group ? `${rows.length} group${rows.length === 1 ? '' : 's'} from ${total} row${total === 1 ? '' : 's'}` : `${total} row${total === 1 ? '' : 's'}${rows.length > 500 ? ', showing the first 500' : ''}`}</p><div class="res"><table><thead><tr>${cols.map((c, i) => `<th class="${num[i] ? 'n' : ''}"><button data-s="${esc(c.key)}">${esc(c.name)}${q.sort?.col === c.key ? (q.sort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('')}</tr></thead><tbody>${rows.slice(0, 500).map((r, j) => `<tr ${r.trail ? `data-hit="${j}" title="Go to this row"` : ''}>${cols.map((c, i) => { const x = r.vals[i]; return `<td class="${num[i] ? 'n' : ''}${word(x)}">${esc(E.show(x))}</td>`; }).join('')}</tr>`).join('')}</tbody></table></div>`;
}
const QV = $('queryview');
onFilter(QV, () => q.filters, (fn, k) => { fn(); drawQuery(k === 'v' || k === 'col'); }, () => { const f = result.fields; return (f.find(c => c.depth === q.level.length) || f[0])?.key; });
QV.addEventListener('change', e => { const v = e.target.value, id = e.target.id; if (id === 'ql') { q.level = E.levels(calc, ctx)[+v]; q.filters = []; q.group = q.of = ''; q.sort = null; } else if (id === 'qg') { q.group = v; q.sort = null; } else if (id === 'qh') q.how = v; else if (id === 'qo') q.of = v; else return; drawQuery(); $(id)?.focus(); });
QV.addEventListener('click', e => {
  const s = e.target.closest('[data-s]'), h = e.target.closest('[data-hit]');
  if (s) { q.sort = { col: s.dataset.s, dir: q.sort?.col === s.dataset.s ? -q.sort.dir : 1 }; drawQuery(true); QV.querySelector(`[data-s="${CSS.escape(q.sort.col)}"]`)?.focus(); }
  else if (h) { const base = st.path.slice(), tr = result.rows[+h.dataset.hit].trail, path = tr.slice(1).map((t, i) => ({ row: tr[i].row.id, col: null, sheet: t.sheet })); for (let i = 0; i < path.length; i++) { const cells = tr[i].row.cells; path[i].col = Object.keys(cells).find(k => cells[k]?.s === path[i].sheet); delete path[i].sheet; } goTo([...base, ...path]); const r = vis.findIndex(i => ctx.sheet.rows[i].id === tr.at(-1).row.id); if (r < 0) toast('That row is hidden by the filter on this sheet.'); select(Math.max(0, r), 0); after(); }
  else if (e.target.id === 'qc') openQuery(); else if (e.target.id === 'qx') save('query.csv', csv(result.cols.map(c => c.name), result.rows.map(r => result.cols.map((_, i) => r.vals[i]))));
});

/* ---------- buttons ---------- */
$('again').onclick = repeatDialog; $('today').onclick = todayEntry; $('streak').onclick = () => streakDialog(); $('prev').onclick = () => sibling(-1); $('next').onclick = () => sibling(1);
$('unfilter').onclick = () => { change(() => { ctx.sheet.view.filters = []; }); $('grid').focus({ preventScroll: true }); };
$('crumbs').onclick = e => { const u = e.target.closest('[data-up]'); if (u) u.dataset.up === 'home' ? goTo([], null, book.tabs[0]) : st.file && +u.dataset.up === st.path.length ? closeFile() : (leaveFile(), goUp(+u.dataset.up)); };
$('burger').onclick = menu;

/* ---------- start ---------- */
/* ---------- the online copy ---------- */
async function link2(pristine) {
  const host = window.homeServer || window.claude;                      // your own server, or Claude's storage
  const [d, u] = await Promise.all([host.use('db').catch(() => null), host.use('user').catch(() => null)]); const id = u && await u.id().catch(() => null); if (!d || !id) return null;
  if (who !== id) { agreed = new Map(); who = id; }
  cloud = Sync.connect({ db: d, root: `data/users/${id}/book`, uid: E.uid, base: agreed, pristine, say: (t, bad) => say(t, bad), local: () => book, busy: () => !!(edit || fxAt || fileT || timer || drag || dlg.open), save: b => { agreed = b; if (!timer) timer = setTimeout(flushQuiet, 300); }, meet, apply: b => {
    const row = ctx && rowAt(sel.r)?.id; book = E.upgrade(b); saved = JSON.stringify(book); if (base !== null) base = saved; undo = []; redo = []; if (ctx) redraw(row);
  } });
  say('Connecting…'); return cloud;
}
/* Saves what sync just agreed, without asking sync to look again */
async function flushQuiet() { clearTimeout(timer); timer = 0; const text = saved; saving++; if (db) try { await dbPut([['book', text], ['agreed', { who, parts: [...agreed] }]]); onDisk = text; chan?.postMessage('saved'); } catch (e) { say('This browser could not save', true); } saving--; }
/* First sync on a device that already has its own data */
let later = false;
function meet(online) {
  if (later) return null;
  const names = b => b.tabs[0].sheet.rows.flatMap(r => Object.values(r.cells)).filter(E.isSheet).map(v => v.t).filter(Boolean).slice(0, 6).join(', ') || 'nothing yet';
  if (db) dbPut('before-sync', saved).catch(() => {});
  return new Promise(done => {
    let ans = null; dialog(`<h2>Two sets of data</h2><p>There is already data online, and this device has its own.</p><p>Online: ${esc(names(online))}<br>This device: ${esc(names(book))}</p><div class="menu"><button value="both">Keep both<small>This device's Home becomes a page on the online one</small></button><button value="online">Use the online data<small>Replaces what is on this device</small></button><button value="here">Use this device's data<small>Replaces what is online</small></button><button value="close">Decide later</button></div>`, a => { ans = a; });
    const shut = dlg.onclose; dlg.onclose = e => { dlg.onclose = shut; shut?.call(dlg, e); if (ans === 'online') return done(online); if (ans === 'here') return done(book); if (ans === 'both') return done(both(online)); later = true; say('Not syncing. Reload to choose', true); done(null); };
  });
}
function both(online) {
  const ids = new Set(Sync.split(online).keys()), h = online.tabs[0].sheet, mine = structuredClone(book), v = { s: mine.tabs[0].sheet, t: 'From this device' }, clash = [...Sync.split(mine).keys()].some(k => k !== 'meta' && k !== 's:settings-sheet' && ids.has(k));
  if (!h.cols.length) h.cols.push(E.autoCol([])); const page = clash ? E.copyValue(v) : v; h.rows.push(E.newRow({ [h.cols[0].id]: page })); const T = online.tabs[2].sheet; if (!T.cols.length) T.cols.push(E.autoCol([]));
  for (const x of E.templateList(mine)) if (!ids.has('s:' + x.T.id)) T.rows.push(E.newRow({ [T.cols[0].id]: { s: x.T, t: x.name } }));
  if (!clash) online.streaks.push(...mine.streaks.filter(g => !online.streaks.some(x => x.id === g.id)));
  for (const f of mine.files) if (!ids.has('f:' + f.id)) { let nm = f.name, k = 2; while (E.findFile(online, nm)) nm = `${f.name} ${k++}`; online.files.push({ ...f, name: nm }); }
  return online;
}

async function start(back = {}) {
  let text = null, failed = false;
  try { db = await openDb(); onDisk = await dbGet('book') || ''; text = lateEdits(onDisk) || null; } catch (e) { db = null; failed = true; }
  let example = false, moved = false;
  if (text) try { book = JSON.parse(text); if (!book.tabs?.length) throw 0; if (book.v !== 6) { await dbPut('before-v6', text); book = E.upgrade(book); moved = true; } else book = E.upgrade(book); } catch (e) { book = null; try { await dbPut('damaged-' + Date.now(), text); } catch (x) {} }
  const back0 = book && !failed ? await dbGet('agreed').catch(() => null) : null; if (back0 && Array.isArray(back0.parts)) { agreed = new Map(back0.parts); who = back0.who; }
  if (!book) { book = E.sample(); example = true; }
  saved = JSON.stringify(book); const untouched = example ? saved : null;
  if (back.st && Array.isArray(back.st.path)) st = back.st; if (back.sel) sel = back.sel; else sel = { r: 0, c: 0, r2: 0, c2: 0 };
  const show = () => { $('wait').hidden = true; redraw(); }, linking = window.homeServer || window.claude?.use ? link2(() => untouched !== null && saved === untouched) : null;
  if (linking && example) await Promise.race([linking.then(c => c && c.first), new Promise(r => setTimeout(r, 9000))]);
  show(); if (!cloud) say(failed ? 'Not saved' : example ? 'Showing example data' : 'Saved on this device', failed); if (failed) toast('This browser is blocking storage, so changes last only until you close the page. Export a backup to keep them.');
  document.fonts?.ready.then(() => { if (fit && !edit) redraw(rowAt(sel.r)?.id); });
  if (moved) store();
  if (st.file) base = saved;
  if (back.draft) startEdit(back.draft); else (st.file ? $('md') : $('grid')).focus({ preventScroll: true });
  getDown(); try { navigator.storage?.persist?.().catch(() => {}); } catch (e) {}
  try { chan = new BroadcastChannel('nested-spreadsheet'); chan.onmessage = async () => { if (timer || fileT) return; const t = await dbGet('book'); if (t) onDisk = t; if (t && t !== saved) { stopEdit(false); book = E.upgrade(JSON.parse(t)); saved = JSON.stringify(book); cloud?.changed(); if (base !== null) base = saved; undo = []; redo = []; redraw(); toast('Updated with changes from another tab.'); } }; } catch (e) {}
  let day = E.todayIso(); setInterval(() => { if (day !== E.todayIso()) { day = E.todayIso(); if (!edit && document.activeElement !== fx) redraw(); } }, 60000);
}
const hot = window.claude?.hot; hot?.snapshot?.(() => ({ st, sel, draft: edit && edit.el.type !== 'date' && edit.el.value !== edit.was ? edit.el.value : null }));
hot?.ready ? hot.ready(d => start(d || {})) : start(hot?.data ?? {});
}
