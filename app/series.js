/* Series: works out what comes next. Used by dragging the fill handle, the suggestion in an empty cell, Today and Repeat.
   It understands dates (also inside names, like 28-12-26 or "Mon 28 Dec"), numbers, "Week 3", weekdays, months, and repeating
   cycles like Push, Pull, Legs. Dates are read day first. */
const Series = (() => {
  const E = typeof Engine !== 'undefined' ? Engine : require('./engine.js');
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const two = n => String(n).padStart(2, '0'), parts = iso => { const [y, m, d] = iso.split('-').map(Number); return { y, m, d, w: new Date(iso + 'T00:00:00Z').getUTCDay() }; };
  const toN = iso => Date.parse(iso + 'T00:00:00Z') / 864e5, addDays = (iso, n) => E.nToIso(toN(iso) + n);
  const addMonths = (iso, n) => { const { y, m, d } = parts(iso), k = y * 12 + m - 1 + n, Y = Math.floor(k / 12), M = k - Y * 12, last = new Date(Date.UTC(Y, M + 1, 0)).getUTCDate(); return `${Y}-${two(M + 1)}-${two(Math.min(d, last))}`; };
  /* YYYY YY MMMM MMM MM M DD D dddd ddd, as in Obsidian */
  function format(iso, f) { const p = parts(iso); return f.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DD|D|dddd|ddd/g, (t, raw) => raw !== undefined ? raw : { YYYY: p.y, YY: two(p.y % 100), MMMM: MONTHS[p.m - 1], MMM: MONTHS[p.m - 1].slice(0, 3), MM: two(p.m), M: p.m, DD: two(p.d), D: p.d, dddd: DAYS[p.w], ddd: DAYS[p.w].slice(0, 3) }[t]); }
  const real = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate() ? `${y}-${two(m)}-${two(d)}` : null;

  /* The first date written inside some text: { iso, at, len, f } where f writes another date the same way */
  function findDate(text) {
    const now = new Date().getFullYear(), near = y => Math.abs(y - now) <= 15; let m;
    if ((m = /(?<!\d)(\d{4})([-./_ ])(\d{1,2})\2(\d{1,2})(?!\d)/.exec(text))) { const iso = real(+m[1], +m[3], +m[4]); if (iso) return { iso, at: m.index, len: m[0].length, f: ['YYYY', m[3].length > 1 ? 'MM' : 'M', m[4].length > 1 ? 'DD' : 'D'].join(m[2]) }; }
    if ((m = /(?<!\d)(\d{1,2})([-./_ ])(\d{1,2})\2(\d{4}|\d\d)(?!\d)/.exec(text))) {
      const y = m[4].length > 2 ? +m[4] : 2000 + +m[4], a = +m[1], b = +m[3], Y = m[4].length > 2 ? 'YYYY' : 'YY', A = m[1].length > 1, B = m[3].length > 1, out = (iso, f) => iso && { iso, at: m.index, len: m[0].length, f: f.join(m[2]) };
      const r = (near(y) && (out(real(y, b, a), [A ? 'DD' : 'D', B ? 'MM' : 'M', Y]) || out(real(y, a, b), [A ? 'MM' : 'M', B ? 'DD' : 'D', Y]))) || (Y === 'YY' && near(2000 + a) && out(real(2000 + a, b, +m[4]), ['YY', B ? 'MM' : 'M', 'DD'])); if (r) return r;
    }
    if ((m = /(?:\b(mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(day)?,? )?(?<!\d)(\d{1,2}) (jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b(?:,? (\d{4})(?!\d))?/i.exec(text))) {
      const mo = MONTHS.findIndex(x => x.slice(0, 3).toLowerCase() === m[4].slice(0, 3).toLowerCase()), iso = real(m[5] ? +m[5] : now, mo + 1, +m[3]);
      if (iso) return { iso, at: m.index, len: m[0].length, f: (m[1] ? (m[2] ? 'dddd ' : 'ddd ') : '') + (m[3].length > 1 && m[3][0] === '0' ? 'DD' : 'D') + ' ' + (m[4].length > 3 ? 'MMMM' : 'MMM') + (m[5] ? ' YYYY' : '') };
    }
    return null;
  }
  const redate = (text, iso) => { const d = findDate(text); return d ? text.slice(0, d.at) + format(iso, d.f) + text.slice(d.at + d.len) : text; };

  /* A cell as { k: date|number|file|sheet|text, ... }; null for blanks, formulas and unnamed sheets */
  function token(book, raw) {
    if (E.isBlank(raw)) return null; if (raw.d) return { k: 'date', iso: raw.d }; if (raw.f) { const f = book.files.find(x => x.id === raw.f); return f ? { k: 'file', text: raw.t || f.name } : null; } if (raw.s) return raw.t ? { k: 'sheet', text: raw.t } : null;
    if (typeof raw === 'number') return { k: 'number', n: raw }; return typeof raw === 'string' && !/^[=']/.test(raw) ? { k: 'text', text: raw } : null;
  }
  const dateOf = t => !t ? null : t.k === 'date' ? t.iso : t.text !== undefined ? findDate(t.text)?.iso || null : null;
  /* days between entries, or whole months; one day when it's uneven */
  function stepper(list) {
    const last = list.at(-1), prev = list.at(-2), older = list.at(-3); if (!prev || prev === last) return n => addDays(last, n);
    const gap = toN(last) - toN(prev), P = parts(prev), L = parts(last), months = (L.y - P.y) * 12 + L.m - P.m; if (months && addMonths(prev, months) === last && Math.abs(gap) > 27) return n => addMonths(last, months * n);
    return older && toN(prev) - toN(older) !== gap ? n => addDays(last, n) : n => addDays(last, gap * n);
  }
  const named = (text, long, short) => { const i = long.findIndex(x => x.toLowerCase() === text.toLowerCase()), j = long.findIndex(x => x.slice(0, 3).toLowerCase() === text.toLowerCase()); return i >= 0 ? [i, false] : j >= 0 ? [j, true] : null; };
  const like = (a, b) => b === a.toLowerCase() ? b : a === a.toUpperCase() && a.length > 1 ? b.toUpperCase() : a === a.toLowerCase() ? b.toLowerCase() : b;
  const numbered = t => { const m = /^([\s\S]*?)(\d+)(\D*)$/.exec(t); return m && /[a-z#]/i.test(m[1] + m[3]) ? { pre: m[1], n: +m[2], post: m[3], pad: m[2][0] === '0' ? m[2].length : 0 } : null; };

  /* tokens, oldest first -> n => the nth one after them, or null when there is no series */
  function from(tokens) {
    const last = tokens.at(-1); if (!last || tokens.some(t => !t || t.k !== last.k)) return null; const put = text => ({ ...last, text });
    if (last.k === 'date') { const s = stepper(tokens.map(t => t.iso)); return n => ({ k: 'date', iso: s(n) }); }
    if (last.k === 'number') { if (tokens.length < 2) return null; const d = last.n - tokens.at(-2).n; for (let i = 1; i < tokens.length; i++) if (Math.abs(tokens[i].n - tokens[i - 1].n - d) > 1e-9) return null; return n => ({ k: 'number', n: +(last.n + d * n).toPrecision(12) }); }
    if (findDate(last.text)) { const all = tokens.map(t => findDate(t.text)?.iso), s = stepper(all.slice(all.lastIndexOf(undefined) + 1)); return n => put(redate(last.text, s(n))); }
    for (const L of [DAYS, MONTHS]) { const a = named(last.text, L); if (a) { const p = tokens.length > 1 ? named(tokens.at(-2).text, L) : null, d = p ? (a[0] - p[0] + L.length) % L.length || L.length : 1; return n => { const w = L[(a[0] + d * n) % L.length]; return put(like(last.text, a[1] ? w.slice(0, 3) : w)); }; } }
    const a = numbered(last.text); if (a) { const p = tokens.length > 1 ? numbered(tokens.at(-2).text) : null, d = p && p.pre === a.pre && p.post === a.post ? a.n - p.n : 1; if (tokens.length > 1 && !(p && p.pre === a.pre && p.post === a.post)) return null; return n => { const v = a.n + d * n; return v < 0 ? put(last.text) : put(a.pre + String(v).padStart(a.pad, '0') + a.post); }; }
    return null;
  }
  /* Push, Pull, Legs, Push, Pull, Legs -> Push. Needs the whole cycle to have come round once. */
  function cycle(tokens) { const t = tokens.map(x => x && x.text !== undefined ? x.text.toLowerCase() : null); for (let p = 2; p <= 7 && p * 2 <= t.length; p++) { const tail = t.slice(-p * 2); if (tail.every(x => x) && tail.slice(0, p).every((x, i) => x === tail[i + p]) && new Set(tail).size > 1) return tokens.at(-p); } return null; }

  /* ---------- a column's name pattern: {Date:DD-MM-YY}.md, {Date} {Workout}, Week {#} ---------- */
  function fromPattern(calc, ctx, col, row, index, sheetName) {
    let ready = true; const text = col.fill.replace(/\{([^{}:]+)(?::([^{}]+))?\}/g, (all, name, f) => {
      name = name.trim(); if (name === '#') return index + 1; if (E.same(name, 'today')) return format(E.todayIso(), f || 'YYYY-MM-DD'); if (E.same(name, 'sheet')) return sheetName || '';
      const c = ctx.cols.find(k => k !== col && E.same(k.name, name)); if (!c) { ready = false; return ''; } const v = row ? calc.value(ctx, row, c) : null; if (E.isBlank(v) || v instanceof E.Err || (v && v.ctx && !v.t)) { ready = false; return ''; }
      return v instanceof E.Day ? format(E.nToIso(v.n), f || 'YYYY-MM-DD') : E.show(v);
    }); return ready && text.trim() ? text.trim() : null;
  }
  const asToken = (col, text) => /\.md$/i.test(text) ? { k: 'file', text: text.replace(/\.md$/i, '') } : col.type === 'sheet' ? { k: 'sheet', text } : { k: 'text', text };
  const above = (book, ctx, col, index, max = 60) => { const out = []; for (let i = Math.min(index, ctx.sheet.rows.length) - 1; i >= 0 && out.length < max; i--) { const v = ctx.sheet.rows[i].cells[col.id]; if (!E.isBlank(v)) out.unshift(token(book, v)); } return out; };
  const tail = l => { const k = l.at(-1)?.k; if (!k) return []; let i = l.length; while (i && l[i - 1]?.k === k) i--; return l.slice(i); };
  const has = (l, t) => l.some(x => x.k === t.k && x.text === t.text && x.iso === t.iso && x.n === t.n);

  /* What an empty cell could be: [{ why, ...token }], best first */
  function suggest(book, calc, ctx, index, col, sheetName) {
    if (!col || col.type === 'formula') return []; const out = [], row = ctx.sheet.rows[index], add = (why, t) => { if (t && !has(out, t)) out.push({ ...t, why }); };
    if (col.fill) { const p = fromPattern(calc, ctx, col, row, index, sheetName); if (p) add('pattern', asToken(col, p)); }
    const l = tail(above(book, ctx, col, index)); if (!l.length) return out; const last = l.at(-1), d = dateOf(last), today = E.todayIso();
    const beside = row && ctx.cols.filter(c => c !== col).map(c => dateOf(token(book, row.cells[c.id]))).find(Boolean);     // a date already in this row wins
    if (d) { const on = iso => last.k === 'date' ? { k: 'date', iso } : { ...last, text: redate(last.text, iso) }; if (beside) add('same date', on(beside)); else { if (!l.some(t => dateOf(t) === today)) add('today', on(today)); add('next', from(l.slice(-3))(1)); } return out; }
    if (last.k === 'number') { if (l.length > 2) { const f = from(l.slice(-3)); if (f && f(1).n !== last.n) add('next', f(1)); } return out; }
    if (l.length > 1) { const f = from(l.slice(-2)); if (f && f(1).text !== last.text) add('next', f(1)); } add('next in cycle', cycle(l)); return out;
  }

  /* ---------- daily entries ---------- */
  const dateIn = (book, ctx, row) => { for (const c of ctx.cols) { const d = c.type === 'formula' ? null : dateOf(token(book, row.cells[c.id])); if (d) return d; } return null; };
  const lastUsed = ctx => ctx.sheet.rows.findLastIndex(E.rowUsed);
  /* Does this sheet keep dated entries? */
  function daily(book, ctx) { if (ctx.cols.some(c => c.type === 'date' || /\{today[:}]/i.test(c.fill || ''))) return true; const i = lastUsed(ctx); return i >= 0 && !!dateIn(book, ctx, ctx.sheet.rows[i]) && ctx.sheet.rows.length > 0; }
  const todayRow = (book, ctx) => { const t = E.todayIso(); return ctx.sheet.rows.findLastIndex(r => dateIn(book, ctx, r) === t); };

  /* What a new text file starts with, taken from the one before it */
  function starter(prev, iso, mode) {
    if (!prev || mode === 'empty') return ''; const old = findDate(prev.name)?.iso, date = l => old && iso && findDate(l)?.iso === old ? redate(l, iso) : l, L = prev.text.split('\n'); if (mode === 'copy') return L.map(date).join('\n');
    let code = false; const keep = L.filter(l => { if (/^```/.test(l)) { code = !code; return false; } return !code && (/^#{1,6} /.test(l) || (mode === 'checklist' && /^\s*[-*] \[[ xX]\] /.test(l))); }).map(l => date(l).replace(/^(\s*[-*] )\[[xX]\]/, '$1[ ]'));
    return keep.map((l, i) => (i && /^#/.test(l) ? '\n' : '') + l).join('\n') + (keep.length ? '\n' : '');
  }
  /* A token as something a cell can hold. from: the raw cell it follows, for text file starts and sheet contents. */
  function make(book, t, was, opt = {}) {
    if (t.k === 'date') return { d: t.iso }; if (t.k === 'number') return t.n; if (t.k === 'text') return t.text;
    if (t.k === 'file') { const nm = t.text.replace(/\.md$/i, ''), prev = was?.f && book.files.find(f => f.id === was.f), f = E.findFile(book, nm) || E.newFile(book, nm, starter(prev, findDate(nm)?.iso, opt.files || 'headings')); return { f: f.id }; }
    const T = E.templates(book).get(was?.s?.use || opt.use); return { s: T ? E.fromTemplate(T) : was?.s && opt.copy ? E.copyValue(was).s : E.newSheet(was?.s ? structuredClone(was.s.cols) : []), t: t.text };
  }
  /* The cells of a new entry for a day: dates, dated names, numbered names, cycles and patterns. Everything else starts empty. */
  function entry(book, calc, ctx, iso, opt = {}) {
    const n = lastUsed(ctx) + 1, row = E.newRow(), prev = c => { for (let i = n - 1; i >= 0; i--) { const v = ctx.sheet.rows[i].cells[c.id]; if (!E.isBlank(v)) return v; } }; const later = [];
    for (const c of ctx.cols) {
      if (c.type === 'formula') continue; if (c.fill) { later.push(c); continue; } const l = tail(above(book, ctx, c, n)), last = l.at(-1);
      if (c.type === 'date') { row.cells[c.id] = { d: iso }; continue; } if (!last) continue;
      if (dateOf(last)) row.cells[c.id] = make(book, last.k === 'date' ? { k: 'date', iso } : { ...last, text: redate(last.text, iso) }, prev(c), { ...opt, use: c.use });
      else if (last.text !== undefined && l.length > 1) { const f = from(l.slice(-2)), t = (f && f(1).text !== last.text ? f(1) : null) || cycle(l); if (t) row.cells[c.id] = make(book, t, prev(c), { ...opt, use: c.use }); }
    }
    ctx.sheet.rows.splice(n, 0, row); for (const c of later) { const p = fromPattern(new E.Calc(book), ctx, c, row, n, opt.name); if (p) row.cells[c.id] = make(book, asToken(c, p), prev(c), { ...opt, use: c.use }); } ctx.sheet.rows.splice(n, 1);
    return row;
  }
  /* A repeated row: its dates move to iso (dates and dated names alike), and dated text files become new files */
  function moveOn(book, row, iso, opt = {}) { if (!iso) return row; for (const k in row.cells) { const v = row.cells[k], t = token(book, v); if (!t || !dateOf(t)) continue; if (t.k === 'date') row.cells[k] = { d: iso }; else if (t.k === 'file') row.cells[k] = make(book, { ...t, text: redate(t.text, iso) }, v, opt); else if (t.k === 'sheet') row.cells[k] = { ...v, t: redate(t.text, iso) }; else row.cells[k] = redate(v, iso); } return row; }
  return { findDate, redate, format, token, dateOf, from, cycle, suggest, daily, todayRow, dateIn, entry, moveOn, make, starter, fromPattern, addDays, lastUsed };
})();
(typeof Engine !== 'undefined' ? Engine : require('./engine.js')).dateInside = t => Series.findDate(t)?.iso || null;   // lets formulas read dates inside names
if (typeof module !== 'undefined') module.exports = Series;
