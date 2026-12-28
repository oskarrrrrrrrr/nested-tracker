/* Graphs over time. A graph starts at the dated rows of one sheet, follows a path of headings down through the sheets
   nested in them, works out a formula on every row it finds there, and adds the results up per day, week, month or year.
   g: { id, path: [heading, ...], f: 'Reps * Weight', how, per, only?, kind: 'bar'|'line', span?: months, name? } */
const Graphs = (() => {
  const E = typeof Engine !== 'undefined' ? Engine : require('./engine.js'), same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const HOWS = [['sum', 'Total'], ['max', 'Highest'], ['min', 'Lowest'], ['avg', 'Average'], ['count', 'Number of rows']], PERS = [['day', 'day'], ['week', 'week'], ['month', 'month'], ['year', 'year']];

  /* What each column is called: its own name, or the heading typed in the first used row when that row is all plain words.
     top: the dated sheet itself, where the heading row is the one without a date. */
  function heads(calc, c, isDated) {
    if (c.heads) return c.heads;
    const first = c.sheet.rows.find(E.rowUsed), vals = first ? c.cols.map(k => first.cells[k.id]).filter(v => !E.isBlank(v)) : [];
    const typed = !!first && c.cols.every(k => k.auto || E.isBlank(first.cells[k.id])) && !(isDated && isDated(first)) && vals.every(v => typeof v === 'string' && v[0] !== '=' && /^[^\d]/.test(v));
    return c.heads = { row: typed ? first : null, names: c.cols.map((k, i) => !k.auto ? k.name : typed && typeof first.cells[k.id] === 'string' && first.cells[k.id].trim() ? first.cells[k.id].trim().replace(/^'/, '') : k.name) };
  }
  /* A heading, or a column letter */
  const find = (c, h, name) => { let i = h.names.findIndex(n => same(n, name)); if (i < 0) i = c.cols.findIndex(k => same(k.name, name)); if (i < 0 && /^[a-z]{1,2}$/i.test(name)) i = c.cols.findIndex((_, j) => same(E.colName(j), name)); return i; };
  const inside = (c, k) => c.sheet.rows.some(w => E.isSheet(w.cells[k.id]));

  /* 'Reps * Weight', '[Set type]', 'B * C' -> a formula this sheet understands. Null when it lacks one of the columns. */
  function fit(src, c, h) {
    const key = src + '\n' + h.names.join('\n'), hit = c.fits?.get(key); if (hit !== undefined) return hit;
    const T = E.lex(src), used = [], names = h.names.map(n => ({ n, w: E.lexWords(n) })).filter(x => x.w).sort((a, b) => b.w.length - a.w.length); let out = '=', gone = null;
    const col = i => { used.push(i); return `[${c.cols[i].name}]`; };
    for (let i = 0; i < T.length; i++) {
      const t = T[i];
      if (t.t === 'br') { const nm = t.x.slice(1, -1), prev = T.slice(0, i).findLast(x => x.t !== 'ws'); if (prev?.x === '.' || same(nm, '#all')) { out += t.x; continue; } const k = find(c, h, nm); if (k < 0) { gone = nm; break; } out += col(k); continue; }
      if (t.t !== 'id') { out += t.x; continue; }
      const next = T.slice(i + 1).find(x => x.t !== 'ws'); if (next?.x === '(' || /^(true|false)$/i.test(t.x)) { out += t.x; continue; }
      const m = names.find(x => x.w.every((w, j) => T[i + j] && same(T[i + j].x, w)));                       // headings of several words need no brackets
      if (m) { out += col(h.names.indexOf(m.n)); i += m.w.length - 1; continue; }
      const k = find(c, h, t.x); if (k < 0) { gone = t.x; break; } out += col(k);
    }
    const r = gone === null ? { f: out, used } : { gone }; (c.fits ||= new Map()).set(key, r); return r;
  }
  const tidy = f => String(f || '').trim().replace(/^=/, '').replace(/[×✕]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-');

  /* Every sheet at the end of the path under one dated row, with the words met on the way (for "only") */
  function down(calc, c, row, path, words) {
    let at = [[c, [row], words]];
    for (const name of path) {
      const out = [];
      for (const [k, rows, w] of at) {
        const h = heads(calc, k, k === c ? () => true : null); let i = find(k, h, name);
        if (i < 0 || !inside(k, k.cols[i])) { const deep = k.cols.filter(x => inside(k, x)); if (deep.length === 1) i = k.cols.indexOf(deep[0]); }   // a day without the heading typed in
        if (i < 0) continue;
        for (const q of rows) { const ch = calc.child(k, q, k.cols[i]); if (!ch) continue; const hh = heads(calc, ch); out.push([ch, ch.sheet.rows.filter(x => x !== hh.row && E.rowUsed(x)), [...w, ...text(calc, k, q)]]); }
      }
      at = out;
    }
    return at;
  }
  const text = (calc, c, row) => c.cols.map(k => { const v = calc.value(c, row, k); return typeof v === 'string' ? v : v && v.ctx && v.t ? v.t : null; }).filter(Boolean);

  /* The places a graph can read from: [[], ['Session'], ['Session', 'Exercise']], each with the headings found there */
  function levels(calc, c, date) {
    const out = [], add = (path, k, h) => { let l = out.find(x => x.path.length === path.length && x.path.every((p, i) => same(p, path[i]))); if (!l) out.push(l = { path, cols: [], nums: 0 }); k.cols.forEach((x, i) => {
      const n = h.names[i]; let e = l.cols.find(y => same(y.name, n)); if (!e) { if (!k.sheet.rows.some(w => w !== h.row && !E.isBlank(w.cells[x.id])) && x.auto && same(n, x.name)) return; l.cols.push(e = { name: n, letter: E.colName(i), nums: 0 }); }
      for (const w of k.sheet.rows.slice(0, 400)) if (w !== h.row && typeof calc.value(k, w, x) === 'number') { e.nums++; l.nums++; } }); return l; };
    const seen = new Set(), go = (k, path, top) => { if (seen.has(k) || path.length > 8) return; seen.add(k); const h = heads(calc, k, top ? w => date(w) !== null : null); add(path, k, h); k.cols.forEach((x, i) => { for (const w of k.sheet.rows) { const ch = calc.child(k, w, x); if (ch) go(ch, [...path, h.names[i]], false); } }); };
    go(c, [], true); return out.sort((a, b) => a.path.length - b.path.length);
  }

  const ymd = n => new Date(n * 864e5), num = (y, m, d) => Date.UTC(y, m, d) / 864e5;
  /* First day of the period n is in, and the first day of the next one */
  const start = (n, per, sunday) => { const t = ymd(n); return per === 'day' ? n : per === 'week' ? n - (((n - (sunday ? 3 : 4)) % 7) + 7) % 7 : per === 'month' ? num(t.getUTCFullYear(), t.getUTCMonth(), 1) : num(t.getUTCFullYear(), 0, 1); };
  const next = (n, per) => { const t = ymd(n); return per === 'day' ? n + 1 : per === 'week' ? n + 7 : per === 'month' ? num(t.getUTCFullYear(), t.getUTCMonth() + 1, 1) : num(t.getUTCFullYear() + 1, 0, 1); };

  /* date(row) -> day number or null; today: day number. Returns { points: [{ n, v, rows, now }], used, skipped, error } */
  function run(calc, c, g, date, today, sunday) {
    const src = tidy(g.f), got = new Map(), only = String(g.only || '').trim().toLowerCase(), H = heads(calc, c, w => date(w) !== null), r = { points: [], used: 0, skipped: 0, why: '', error: '' }; let gone = null, sheets = 0, fitted = 0;
    if (!src && g.how !== 'count') { r.error = 'Type a formula, such as a column name.'; return r; }
    try { if (src) E.lex(src); } catch (e) { r.error = e.why || 'That formula has a mistake in it.'; return r; }
    const eldest = g.span ? start(num(ymd(today).getUTCFullYear(), ymd(today).getUTCMonth() - g.span, ymd(today).getUTCDate()), g.per, sunday) : -Infinity;
    for (const row of c.sheet.rows) {
      const n = date(row); if (n === null || n > today || n < eldest || row === H.row) continue; const p = start(n, g.per, sunday);
      for (const [k, rows, words] of down(calc, c, row, g.path || [], [])) {
        sheets++; let F = { f: '', used: [] }; if (src) { F = fit(src, k, heads(calc, k, k === c ? () => true : null)); if (F.gone !== undefined) { gone ??= F.gone; continue; } } fitted++;
        for (const q of rows) {
          if (only && ![...words, ...text(calc, k, q)].some(t => t.toLowerCase().includes(only))) continue;
          let v = 1;
          if (src) {
            if (F.used.length && F.used.every(i => E.isBlank(calc.value(k, q, k.cols[i])))) continue;            // nothing entered here
            try { v = calc.ev(E.parse(F.f), k, q); if (Array.isArray(v) && v.length < 2) v = v[0]; if (v && v.code) throw v; if (typeof v === 'boolean') v = +v; if (typeof v === 'string') v = E.parseNum(v); }
            catch (e) { if (!e || !e.code) throw e; if (e.code === '#ERROR!' || (e.code === '#NAME?' && !F.used.length)) { r.error = e.why || e.code; return r; } r.why ||= e.why || e.code; v = null; }
            if (typeof v !== 'number' || !isFinite(v)) { r.skipped++; continue; }
          }
          r.used++; const b = got.get(p) || { sum: 0, max: -Infinity, min: Infinity, count: 0 }; b.sum += v; b.max = Math.max(b.max, v); b.min = Math.min(b.min, v); b.count++; got.set(p, b);
        }
      }
    }
    if (sheets && !fitted && gone !== null) { r.error = `There is no column called "${gone}" at this level.`; return r; }
    if (!got.size) return r;
    const last = start(today, g.per, sunday), whole = g.how === 'sum' || g.how === 'count';                       // a week without entries is a zero in a total, and a gap in the rest
    for (let p = Math.min(...got.keys()); p <= last; p = next(p, g.per)) { if (r.points.length > 5000) { r.points = []; r.error = 'That is over 5,000 points. Choose a longer period, or check for a very old date.'; return r; }
      const b = got.get(p); if (!b && !whole) continue; r.points.push({ n: p, v: !b ? 0 : +(g.how === 'avg' ? b.sum / b.count : b[g.how]).toPrecision(12), rows: b ? b.count : 0, now: p === last }); }
    return r;
  }

  const title = g => { const f = tidy(g.f).replace(/\s*\*\s*/g, ' × ').replace(/[[\]]/g, '') || 'rows'; return g.name || `${{ sum: 'Total', max: 'Highest', min: 'Lowest', avg: 'Average', count: 'Number of' }[g.how]} ${f} per ${g.per}${g.only ? ', ' + g.only : ''}`; };
  /* Round numbers for the axis: 0 to at least max, in about four steps */
  function ticks(lo, hi) { if (hi === lo) hi = lo + (Math.abs(lo) || 1); const raw = (hi - lo) / 4, p = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 2.5, 5, 10].find(m => m * p >= raw - 1e-12) * p, a = Math.floor(lo / s + 1e-9) * s, out = []; for (let v = a; v < hi + s * .999; v += s) out.push(+v.toPrecision(12)); return out; }

  const api = { run, levels, title, ticks, start, next, tidy, HOWS, PERS };
  return api;
})();
if (typeof module !== 'undefined') module.exports = Graphs;
