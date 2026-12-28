/* Engine: data model, formulas and queries. No page code in here, so it can be tested on its own.

   Workbook { v:6, tabs:[ Home, Settings, Templates, Shortcuts ] }   each { id, name, sheet }
            and files:[ { id, name, text } ], the Markdown files that cells can link to
            and streaks:[ { id, sheet:<sheet id>, date:<column id>, col?, times, per, sum?, name? } ], the tracked goals
            Any named sheet on Home is a page: a cell named Gym can be used in formulas as Gym!A1 or Gym![Workout].[Reps].
            A template is a sheet on the Templates tab. A sheet with use:<template id> shows the template's columns
            first, then its own. The columns are shared, not copied, so editing a template changes every sheet using it.
            Cells are copied. A copied row (or nested sheet) has o:<id it came from>, so later edits to the template can
            find it and update every cell that still says what the template said.
            Settings is rebuilt from SETTINGS below, so only its values can differ.
   Sheet    { id, cols:[Column], rows:[ { id, cells:{ columnId: value } } ], view? }
            cols are the sheet's OWN columns. A sheet inside a "sheet" column also gets
            the columns of that column's template, which come first.
   Column   { id, name, type, w, formula?, fill?, tpl? }  fill: a pattern for naming new entries   type: any text number date check formula sheet
            tpl = { cols:[Column] } is shared by every sheet in that column.
   Value    string | number | boolean | {d:"2026-12-28"} (a date) | {s:Sheet, t:"its own name"} | {f:fileId, t}. A string starting "=" is a formula. */
const Engine = (() => {
  let n = 0;
  const uid = () => Date.now().toString(36) + (n++).toString(36) + Math.random().toString(36).slice(2, 6);
  const newCol = (name, type = 'any', more = {}) => ({ id: uid(), name, type, ...(type === 'sheet' ? { tpl: { cols: [] } } : {}), ...more });
  const newRow = (cells = {}) => ({ id: uid(), cells });
  const newSheet = (cols = [], rows = []) => ({ id: uid(), cols, rows });
  const isSheet = v => !!(v && v.s);
  const isBlank = v => v === undefined || v === null || v === '';
  const colsOf = (sheet, tpl) => tpl ? [...tpl.cols, ...sheet.cols] : sheet.cols;
  /* Templates by id, and the shared columns a nested sheet gets: its template's, or its column's */
  function templates(book) { const m = new Map(), t = book.tabs[2]; if (t) for (const r of t.sheet.rows) for (const c of t.sheet.cols) { const v = r.cells[c.id]; if (isSheet(v)) m.set(v.s.id, v.s); } return m; }
  const layout = (T, sheet, col) => (sheet.use && T.get(sheet.use)) || (col.type === 'sheet' ? col.tpl : null);
  /* ---------- three-way merge, used by sync and by templates: base, this side, other side ---------- */
  const three = (() => {
  const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, canon(v[k])])) : v;
  const text = v => JSON.stringify(canon(v)), eq = (a, b) => a === b || text(a ?? null) === text(b ?? null);
  const pick = (b, l, r) => eq(l, b) ? r : l;
  const fields = (b, l, r, special = {}) => { const o = {}; for (const k of new Set([...Object.keys(r), ...Object.keys(l)])) { const v = special[k] ? special[k](b?.[k], l[k], r[k]) : pick(b?.[k], l[k], r[k]); if (v !== undefined) o[k] = v; } return o; };
  function list(b = [], l = [], r = [], one) {
    const key = x => typeof x === 'string' ? x : x.id, M = a => new Map(a.map(x => [key(x), x])), B = M(b), L = M(l), R = M(r), keep = new Map();
    for (const k of new Set([...R.keys(), ...L.keys()])) {
      const x = L.get(k), y = R.get(k), z = B.get(k);
      if (x !== undefined && y !== undefined) keep.set(k, one ? one(z, x, y) : x); else if (z === undefined) keep.set(k, x ?? y); else if (!eq(x ?? y, z)) keep.set(k, x ?? y);   // deleted on one side, changed on the other: keep it
    }
    const shared = b.map(key).filter(k => L.has(k)), moved = !eq(l.map(key).filter(k => B.has(k)), shared), [main, other] = moved ? [l, r] : [r, l], order = main.map(key).filter(k => keep.has(k)), at = new Set(order);
    other.map(key).forEach((k, i, all) => { if (!keep.has(k) || at.has(k)) return; let j = i - 1; while (j >= 0 && !at.has(all[j])) j--; let p = j < 0 ? 0 : order.indexOf(all[j]) + 1; if (j >= 0) while (p < order.length && !B.has(order[p]) && !all.includes(order[p])) p++; order.splice(p, 0, k); at.add(k); });
    return order.map(k => keep.get(k));
  }
  const mergeCols = (b, l, r) => list(b, l, r, (z, x, y) => fields(z, x, y, { tpl: (p, q, s) => q && s ? { cols: mergeCols(p?.cols, q.cols, s.cols) } : pick(p, q, s) }));
  const mergeRows = (b, l, r) => list(b, l, r, (z, x, y) => ({ id: x.id, ...(x.o || y.o ? { o: x.o || y.o } : {}), cells: fields(z?.cells, x.cells, y.cells) }));
  return { text, eq, pick, fields, list, mergeCols, mergeRows };
  })(), { mergeCols, mergeRows } = three;
  const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();

  /* ---------- dates: a day number, 0 = 1970-01-01 ---------- */
  class Day { constructor(num) { this.n = Math.floor(num); } }
  const isoToN = s => Date.parse(s + 'T00:00:00Z') / 864e5;
  const nToIso = num => new Date(num * 864e5).toISOString().slice(0, 10);
  const ymd = (y, m, d) => {
    const t = new Date(Date.UTC(y, m - 1, d));
    return y > 999 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
  };
  const todayIso = () => { const t = new Date(); return ymd(t.getFullYear(), t.getMonth() + 1, t.getDate()); };
  const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  function parseDate(text, loose) {
    const s = text.trim().toLowerCase(); let m;
    if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) return ymd(+m[1], +m[2], +m[3]);
    if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d\d)$/.exec(s))) return ymd(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
    if ((m = /^(?:[a-z]{3,9},? )?(\d{1,2}) ([a-z]{3,9})\.?(?:,? (\d{4}))?$/.exec(s)) && (m[3] || loose)) {
      const i = MON.indexOf(m[2].slice(0, 3));
      if (i >= 0) return ymd(+(m[3] || new Date().getFullYear()), i + 1, +m[1]);
    }
    if (loose) {
      if (s === 'today') return todayIso();
      if (s === 'yesterday') return nToIso(isoToN(todayIso()) - 1);
      if (s === 'tomorrow') return nToIso(isoToN(todayIso()) + 1);
      if ((m = /^(\d{1,2})\/(\d{1,2})$/.exec(s))) return ymd(new Date().getFullYear(), +m[2], +m[1]);
    }
    return null;
  }
  const parseNum = t => {
    const s = t.trim();
    if (/^[-+]?(\d{1,3}(,\d{3})+|\d+)?(\.\d+)?(e[-+]?\d+)?%?$/i.test(s) && /\d/.test(s)) {
      const v = parseFloat(s.replace(/,/g, '')); return s.endsWith('%') ? v / 100 : v;
    }
    return null;
  };
  /* what a person typed -> stored value */
  function parseInput(text, type = 'any') {
    if (text.trim() === '') return undefined;
    if (text[0] === '=' && text.length > 1) return text;
    if (text[0] === "'") return text;
    if (type === 'text') return text;
    if (type === 'check' && /^(true|yes|y|1|x)$/i.test(text.trim())) return true;
    if (type === 'check' && /^(false|no|n|0)$/i.test(text.trim())) return false;
    if (/^true$/i.test(text.trim())) return true;
    if (/^false$/i.test(text.trim())) return false;
    if (type !== 'date') { const v = parseNum(text); if (v !== null) return v; }
    if (type !== 'number') { const d = parseDate(text, type === 'date'); if (d) return { d }; }
    return text;
  }
  const inputText = v => isBlank(v) ? '' : isSheet(v) || v.f ? v.t || '' : v.d ? v.d : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v);

  /* ---------- formula text -> tokens ---------- */
  class Err { constructor(code, why = '') { this.code = code; this.why = why; } }
  const RX = [
    ['ws', /\s+/y], ['str', /"(?:[^"]|"")*"/y], ['num', /(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/iy],
    ['tab', /(?:'(?:[^']|'')+'|[A-Za-z_][\w]*)!/y], ['br', /\[[^\]]*\]/y],
    ['cols', /\$?[A-Za-z]{1,2}:\$?[A-Za-z]{1,2}(?![\w(])/y], ['ref', /\$?[A-Za-z]{1,2}\$?[1-9]\d*(?![\w(])/y],
    ['id', /[A-Za-z_][\w.]*/y], ['err', /#REF!/y], ['op', /<>|<=|>=|[-+*/^&=<>%(),:.]/y]];
  function lex(src) {
    const out = []; let i = 0;
    outer: while (i < src.length) {
      for (const [t, rx] of RX) {
        rx.lastIndex = i; const m = rx.exec(src);
        if (m) { out.push({ t, x: m[0] }); i += m[0].length; continue outer; }
      }
      throw new Err('#ERROR!', 'Unexpected "' + src[i] + '"');
    }
    return out;
  }
  const lexWords = s => { try { const T = lex(s); return T.length && T[0].t === 'id' ? T.map(t => t.x) : null; } catch (e) { return null; } };   // a heading as a formula would split it
  const colNum = s => [...s.toUpperCase()].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const colName = i => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  const splitRef = x => { const m = /^(\$?)([A-Za-z]+)(\$?)(\d+)$/.exec(x); return { ac: m[1], c: colNum(m[2]), ar: m[3], r: +m[4] - 1 }; };
  const joinRef = o => o.ac + colName(o.c) + o.ar + (o.r + 1);
  const tabOf = x => { x = x.slice(0, -1); return x[0] === "'" ? x.slice(1, -1).replace(/''/g, "'") : x; };
  const tabText = name => (/^[A-Za-z_]\w*$/.test(name) ? name : "'" + name.replace(/'/g, "''") + "'") + '!';

  /* ---------- tokens -> tree ---------- */
  const parsed = new Map();
  function parse(src) {
    let p = parsed.get(src);
    if (!p) { try { p = build(src); } catch (e) { if (!(e instanceof Err)) throw e; p = e; } if (parsed.size > 5000) parsed.clear(); parsed.set(src, p); }
    if (p instanceof Err) throw p;
    return p;
  }
  function build(src) {
    const T = lex(src.slice(1)).filter(t => t.t !== 'ws'); let i = 0;
    const bad = why => { throw new Err('#ERROR!', why); };
    const is = x => T[i] && T[i].t === 'op' && T[i].x === x;
    const eat = x => is(x) ? (i++, true) : false;
    const need = x => eat(x) || bad('Missing "' + x + '"');
    const LEVEL = [['=', '<>', '<', '>', '<=', '>='], ['&'], ['+', '-'], ['*', '/'], ['^']];
    const bin = l => {
      if (l === LEVEL.length) return unary();
      let a = bin(l + 1);
      while (T[i] && T[i].t === 'op' && LEVEL[l].includes(T[i].x)) { const op = T[i++].x; a = { k: 'bin', op, a, b: bin(l + 1) }; }
      return a;
    };
    const unary = () => {
      if (eat('-')) return { k: 'neg', a: unary() };
      if (eat('+')) return unary();
      let a = atom(); while (eat('%')) a = { k: 'pct', a }; return a;
    };
    function atom() {
      const t = T[i++]; if (!t) bad('The formula stops early');
      if (t.t === 'num') return { k: 'val', v: parseFloat(t.x) };
      if (t.t === 'str') return { k: 'val', v: t.x.slice(1, -1).replace(/""/g, '"') };
      if (t.t === 'err') throw new Err('#REF!', 'This formula used a cell that was deleted');
      if (t.t === 'op' && t.x === '(') { const e = bin(0); need(')'); return e; }
      if (t.t === 'id') {
        const id = t.x.toUpperCase();
        if (eat('(')) {
          const args = [];
          if (!eat(')')) { do args.push(is(',') || is(')') ? { k: 'val', v: null } : bin(0)); while (eat(',')); need(')'); }
          return { k: 'fn', f: id, args };
        }
        if (id === 'TRUE' || id === 'FALSE') return { k: 'val', v: id === 'TRUE' };
        throw new Err('#NAME?', 'Unknown name "' + t.x + '". Column names go in [brackets], text in "quotes".');
      }
      let tab = null, u = t;
      if (t.t === 'tab') { tab = tabOf(t.x); u = T[i++]; if (!u) bad('The formula stops early'); }
      if (u.t === 'ref') {
        const a = splitRef(u.x);
        if (is(':') && T[i + 1] && T[i + 1].t === 'ref') { i++; return { k: 'range', tab, a, b: splitRef(T[i++].x) }; }
        return { k: 'ref', tab, a };
      }
      if (u.t === 'cols') { const [a, b] = u.x.replace(/\$/g, '').split(':').map(colNum); return { k: 'cols', tab, a: Math.min(a, b), b: Math.max(a, b) }; }
      if (u.t === 'br') {
        const path = [u.x.slice(1, -1)];
        while (is('.') && T[i + 1] && T[i + 1].t === 'br') { i++; path.push(T[i++].x.slice(1, -1)); }
        let all = !!tab;
        if (same(path[0], '#all')) { all = true; path.shift(); if (!path.length) bad('[#All] needs a column after it, like [#All].[Reps]'); }
        return { k: 'path', tab, all, path };
      }
      bad('Unexpected "' + u.x + '"');
    }
    const e = bin(0); if (i < T.length) bad('Unexpected "' + T[i].x + '"'); return e;
  }

  /* ---------- pages: Home itself, or a named row on Home that holds a sheet ---------- */
  function page(book, name) {
    const h = book.tabs[0]; if (same(h.name, name)) return { sheet: h.sheet, tpl: null, name: h.name };
    const other = book.tabs.slice(1).find(t => t && same(t.name, name)); if (other) return { sheet: other.sheet, tpl: null, name: other.name };
    for (const row of h.sheet.rows) for (const col of h.sheet.cols) { const v = row.cells[col.id]; if (isSheet(v) && v.t && same(v.t, name)) return { sheet: v.s, tpl: layout(templates(book), v.s, col), row, col, label: col, name: v.t }; }
    for (const row of h.sheet.rows) {
      const c0 = h.sheet.cols.find(c => { const v = row.cells[c.id]; return (typeof v === 'string' && v[0] !== '=') || typeof v === 'number'; });
      if (!c0 || !same(row.cells[c0.id], name)) continue;
      const col = h.sheet.cols.find(c => isSheet(row.cells[c.id])); if (col) return { sheet: row.cells[col.id].s, tpl: layout(templates(book), row.cells[col.id].s, col), row, col, label: c0, name: String(row.cells[c0.id]) };
    }
    return null;
  }
  const pageFor = (book, sheet) => { const h = book.tabs[0]; if (h.sheet === sheet) return h.name; for (const row of h.sheet.rows) for (const c of h.sheet.cols) if (row.cells[c.id]?.s === sheet) { const t = row.cells[c.id].t; if (t) return page(book, t).sheet === sheet ? t : null; const l = h.sheet.cols.find(k => ['string', 'number'].includes(typeof row.cells[k.id])); const p = l && page(book, row.cells[l.id]); return p && p.sheet === sheet ? p.name : null; } return null; };

  /* ---------- evaluating ---------- */
  const err = (code, why) => { throw new Err(code, why); };
  class Calc {
    constructor(book) { this.book = book; this.T = templates(book); this.ctxs = new Map(); }
    ctx(sheet, tpl, parent = null, prow = null) {
      let c = this.ctxs.get(sheet.id);
      if (!c) { c = { sheet, tpl, cols: colsOf(sheet, tpl), parent, prow, memo: new Map() }; this.ctxs.set(sheet.id, c); }
      return c;
    }
    tab(name) {
      const p = page(this.book, name); if (!p) err('#REF!', 'No page called "' + name + '" on Home');
      return p.row ? this.child(this.ctx(this.book.tabs[0].sheet, null), p.row, p.col) : this.ctx(p.sheet, null);
    }
    child(ctx, row, col) { const v = row.cells[col.id]; return isSheet(v) ? this.ctx(v.s, layout(this.T, v.s, col), ctx, row) : null; }
    /* Computed value: null, string, number, boolean, Day, Err, array, or {ctx} for a nested sheet */
    value(ctx, row, col) {
      if (!row || !col) return null;
      let raw = row.cells[col.id];
      if (isSheet(raw)) return { ctx: this.child(ctx, row, col), t: raw.t };
      if (isBlank(raw) && col.type === 'formula' && col.formula && rowUsed(row)) raw = col.formula;
      if (isBlank(raw)) return null;
      if (raw.f) return raw.t || (this.book.files.find(f => f.id === raw.f)?.name ?? 'missing') + '.md';
      if (raw.d) return new Day(isoToN(raw.d));
      if (typeof raw !== 'string') return raw;
      if (raw[0] === "'") return raw.slice(1);
      if (raw[0] !== '=' || raw.length < 2) return raw;
      const key = row.id + '|' + col.id;
      if (ctx.memo.has(key)) { const m = ctx.memo.get(key); return m === Calc.BUSY ? new Err('#CYCLE!', 'This formula depends on itself') : m; }
      ctx.memo.set(key, Calc.BUSY);
      let v;
      try { v = this.ev(parse(raw), ctx, row); if (Array.isArray(v) && v.length < 2) v = v.length ? v[0] : null; if (typeof v === 'number' && !isFinite(v)) v = new Err('#NUM!', 'The result is not a usable number'); }
      catch (e) { if (e instanceof Err) v = e; else { ctx.memo.delete(key); if (e instanceof RangeError) return new Err('#DEEP!', 'Too many formulas chained together'); throw e; } }
      ctx.memo.set(key, v); return v;
    }
    ev(e, ctx, row) {
      switch (e.k) {
        case 'val': return e.v;
        case 'neg': return map1(this.ev(e.a, ctx, row), v => -num(v));
        case 'pct': return map1(this.ev(e.a, ctx, row), v => num(v) / 100);
        case 'bin': return map2(this.ev(e.a, ctx, row), this.ev(e.b, ctx, row), OPS[e.op]);
        case 'ref': { const c = e.tab ? this.tab(e.tab) : ctx; return ok(this.value(c, c.sheet.rows[e.a.r], c.cols[e.a.c])); }
        case 'range': case 'cols': {
          const c = e.tab ? this.tab(e.tab) : ctx, R = c.sheet.rows, out = [], w = e.k === 'cols';
          const c0 = w ? e.a : Math.min(e.a.c, e.b.c), c1 = w ? e.b : Math.max(e.a.c, e.b.c), r0 = w ? 0 : Math.min(e.a.r, e.b.r), r1 = w ? R.length - 1 : Math.max(e.a.r, e.b.r);
          for (let r = r0; r <= Math.min(r1, R.length - 1); r++) for (let k = c0; k <= c1; k++) out.push(this.value(c, R[r], c.cols[k]));
          return out;
        }
        case 'path': return this.path(e, ctx, row);
        case 'fn': return this.fn(e, ctx, row);
      }
    }
    path(e, ctx, row) {
      const c0 = e.tab ? this.tab(e.tab) : ctx;
      let at = (e.all ? c0.sheet.rows : [row]).map(r => [c0, r]);
      for (let i = 0; i < e.path.length; i++) {
        const name = e.path[i], last = i === e.path.length - 1, out = []; let found = false;
        if (i === 0 && !c0.cols.some(c => same(c.name, name))) err('#NAME?', 'No column called "' + name + '" in this sheet');
        for (const [c, r] of at) {
          const col = c.cols.find(k => same(k.name, name)); if (col) found = true;
          if (last) { out.push(col ? this.value(c, r, col) : null); continue; }
          const ch = col && this.child(c, r, col); if (ch) for (const q of ch.sheet.rows) if (rowUsed(q)) out.push([ch, q]);
        }
        if (at.length && !found) err('#NAME?', 'No column called "' + name + '" in the nested sheets');
        if (last) return e.path.length === 1 && !e.all ? ok(out[0]) : out;
        at = out;
      }
    }
    fn(e, ctx, row) {
      const { f, args } = e, go = i => args[i] ? this.ev(args[i], ctx, row) : undefined;
      if (f === 'IF') { need(args, 2); const c = go(0); if (Array.isArray(c)) { const a = go(1), b = args[2] ? go(2) : false; return c.map((x, i) => bool(x) ? pick(a, i) : pick(b, i)); } return bool(c) ? go(1) : args[2] ? go(2) : false; }
      if (f === 'IFS') { for (let i = 0; i + 1 < args.length; i += 2) if (bool(go(i))) return go(i + 1); err('#N/A', 'No condition was true'); }
      if (f === 'IFERROR') { try { const v = go(0); if (Array.isArray(v)) return v.map(x => x instanceof Err ? go(1) : x); return v instanceof Err ? go(1) : v; } catch (x) { if (x instanceof Err) return go(1); throw x; } }
      if (f === 'PARENT') { need(args, 1); return ctx.parent ? this.ev(args[0], ctx.parent, ctx.prow) : err('#REF!', 'This sheet is not inside another one'); }
      if (f === 'ROW') return ctx.sheet.rows.indexOf(row) + 1;
      if (Object.hasOwn(STREAKS, f)) {
        need(args, 1); const list = a => { const v = this.ev(a.k === 'path' && !a.tab && !a.all ? { ...a, all: true } : a, ctx, row); return Array.isArray(v) ? v : [v]; };   // [Date] means the whole column here
        const blank = a => !a || (a.k === 'val' && a.v === null), dates = list(args[0]), done = blank(args[1]) ? null : list(args[1]); if (done && done.length !== dates.length) err('#VALUE!', 'The dates and the habit need to come from the same rows');
        return STREAKS[f](streak(this.book, dates, done, blank(args[2]) ? 1 : num(go(2)), blank(args[3]) ? 'day' : str(go(3)), !blank(args[4]) && /^(sum|total)$/i.test(str(go(4)))));
      }
      const F = Object.hasOwn(FN, f) ? FN[f] : err('#NAME?', 'There is no function called ' + f);
      need(args, F.min ?? 1); return F(...args.map((_, i) => go(i)));
    }
  }
  Calc.BUSY = { busy: 1 };
  const need = (a, k) => { if (a.length < k) err('#ERROR!', 'Needs at least ' + k + ' value' + (k > 1 ? 's' : '')); };
  const ok = v => { if (v instanceof Err) throw v; return v; };
  const rowUsed = r => { for (const k in r.cells) if (!isBlank(r.cells[k])) return true; return false; };
  const pick = (v, i) => Array.isArray(v) ? (i < v.length ? v[i] : null) : v;
  const plain = v => v && v.ctx && v.t ? v.t : v;                    // a named sheet counts as its name
  const one = v => { if (Array.isArray(v)) v = v.length ? v[0] : null; return ok(plain(v)); };
  const num = v => {
    v = one(v); if (v === null || v === undefined) return 0; if (typeof v === 'number') return v; if (typeof v === 'boolean') return +v; if (v instanceof Day) return v.n;
    if (typeof v === 'string') { const p = parseNum(v); if (p !== null) return p; }
    return err('#VALUE!', v.ctx ? 'A sheet was used where a number is needed. Pick a column in it, like [Workout].[Reps]' : '"' + v + '" is not a number');
  };
  const bool = v => { v = one(v); return typeof v === 'string' ? /^true$/i.test(v) || (/^(false)?$/i.test(v) ? false : err('#VALUE!', '"' + v + '" is not true or false')) : v instanceof Day ? true : v && v.ctx ? true : !!v; };
  const fmtNum = v => { if (Number.isInteger(v) && Math.abs(v) < 1e15) return String(v); return String(+v.toPrecision(10)); };
  const str = v => { v = one(v); return v === null || v === undefined ? '' : typeof v === 'number' ? fmtNum(v) : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : v instanceof Day ? nToIso(v.n) : v.ctx ? used(v.ctx) + ' rows' : v; };
  const used = c => c.sheet.rows.reduce((a, r) => a + rowUsed(r), 0);
  const map1 = (a, f) => Array.isArray(a) ? a.map(f) : f(a);
  const map2 = (a, b, f) => {
    const A = Array.isArray(a), B = Array.isArray(b);
    if (!A && !B) return f(a, b);
    if (A && B && a.length !== b.length && a.length !== 1 && b.length !== 1) err('#VALUE!', 'These two lists have different lengths');
    const L = A && (!B || a.length !== 1) ? a.length : b.length;
    return Array.from({ length: L }, (_, i) => f(A ? a[a.length === 1 ? 0 : i] : a, B ? b[b.length === 1 ? 0 : i] : b));
  };
  const rank = v => (v = plain(v), typeof v === 'number' || v instanceof Day ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3);
  const coll = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
  function compare(a, b) {
    a = plain(a); b = plain(b);
    if (isBlank(a) && isBlank(b)) return 0;
    if (a === null || a === undefined) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
    if (b === null || b === undefined) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
    if (typeof a === 'string' && b instanceof Day) { const d = parseDate(a); if (d) a = new Day(isoToN(d)); }
    if (typeof b === 'string' && a instanceof Day) { const d = parseDate(b); if (d) b = new Day(isoToN(d)); }
    const x = rank(a), y = rank(b); if (x !== y) return x - y;
    if (x === 0) return num(a) - num(b);
    if (x === 1) return coll.compare(a, b);
    return x === 2 ? a - b : used(a.ctx) - used(b.ctx);
  }
  const cmp = t => (a, b) => t(compare(one(a), one(b)));
  const dayMath = (a, b, r) => { a = one(a); b = one(b); return (a instanceof Day) !== (b instanceof Day) ? new Day(r) : r; };
  const OPS = {
    '+': (a, b) => dayMath(a, b, num(a) + num(b)), '-': (a, b) => one(b) instanceof Day && !(one(a) instanceof Day) ? num(a) - num(b) : dayMath(a, b, num(a) - num(b)),
    '*': (a, b) => num(a) * num(b), '/': (a, b) => num(b) === 0 ? err('#DIV/0!', 'Dividing by zero or an empty cell') : num(a) / num(b),
    '^': (a, b) => Math.pow(num(a), num(b)), '&': (a, b) => str(a) + str(b),
    '=': cmp(c => c === 0), '<>': cmp(c => c !== 0), '<': cmp(c => c < 0), '>': cmp(c => c > 0), '<=': cmp(c => c <= 0), '>=': cmp(c => c >= 0)
  };
  /* numbers for SUM and friends: lists skip text and blanks, single values must be numbers */
  const nums = args => { const o = []; for (const a of args) if (Array.isArray(a)) { for (const v of a) { ok(v); if (typeof v === 'number') o.push(v); else if (v instanceof Day) o.push(v.n); } } else if (a !== null && a !== undefined) o.push(num(a)); return o; };
  const flat = args => args.flat().map(ok), full = args => flat(args).filter(v => !isBlank(v));
  const keepDay = (args, v) => { const l = full(args); return l.length && l.every(x => x instanceof Day) ? new Day(v) : v; };
  const max = l => l.reduce((a, b) => Math.max(a, b), -Infinity), min = l => l.reduce((a, b) => Math.min(a, b), Infinity), sum = l => l.reduce((a, b) => a + b, 0);
  const avg = l => l.length ? sum(l) / l.length : err('#DIV/0!', 'There are no numbers to average');
  function matcher(c) {
    c = one(c); let op = '=', v = c;
    if (typeof c === 'string') { const m = /^(<>|<=|>=|=|<|>)([\s\S]*)$/.exec(c); if (m) { op = m[1]; v = m[2]; } const p = parseInput(String(v)); v = p === undefined ? null : p && p.d ? new Day(isoToN(p.d)) : p; }
    if (typeof v === 'string' && /[*?]/.test(v) && (op === '=' || op === '<>')) {
      const rx = new RegExp('^' + v.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[\\s\\S]*').replace(/\?/g, '.') + '$', 'i');
      return x => (x = plain(x), typeof x === 'string' && rx.test(x)) === (op === '=');
    }
    return x => { if (x instanceof Err) return false; if (v === null) return isBlank(x) === (op === '='); if (isBlank(x)) return op === '<>'; if (rank(x) !== rank(v)) return op === '<>'; return OPS[op](x, v); };
  }
  const arr = v => Array.isArray(v) ? v : [v];
  function ifs(vals, crit) {
    const t = []; for (let i = 0; i + 1 < crit.length; i += 2) { const l = arr(crit[i]); if (vals && l.length !== arr(vals).length) err('#VALUE!', 'The lists have different lengths'); t.push([l, matcher(crit[i + 1])]); }
    if (!t.length) err('#ERROR!', 'Needs a list and a condition');
    return arr(vals ?? t[0][0]).filter((_, i) => t.every(([l, m]) => m(l[i])));
  }
  const round = (v, d, f) => { const p = 10 ** num(d ?? 0), x = num(v) * p, s = Math.sign(x), y = +Math.abs(x).toPrecision(14); return s * f(y) / p; };
  const datePart = f => { const g = v => { v = one(v); if (typeof v === 'string') { const d = parseDate(v); if (d) v = new Day(isoToN(d)); } return f(new Date(num(v) * 864e5)); }; return v => map1(v, g); };
  const each = f => (v, ...r) => map1(v, x => f(x, ...r));
  const nth = (l, k, s) => { const a = nums([l]).sort((x, y) => s * (x - y)), i = num(k); return i >= 1 && i <= a.length ? a[Math.floor(i) - 1] : err('#NUM!', 'There are only ' + a.length + ' numbers'); };
  const uniq = l => { const seen = new Set(); return l.filter(v => { const k = rank(v) + str(v).toLowerCase(); return !seen.has(k) && seen.add(k); }); };
  const min0 = f => { f.min = 0; return f; }, min2 = f => { f.min = 2; return f; }, min3 = f => { f.min = 3; return f; };
  const FN = {
    SUM: (...a) => sum(nums(a)), AVERAGE: (...a) => avg(nums(a)), MIN: (...a) => { const l = nums(a); return l.length ? keepDay(a, min(l)) : 0; }, MAX: (...a) => { const l = nums(a); return l.length ? keepDay(a, max(l)) : 0; },
    COUNT: (...a) => a.flat().filter(v => typeof v === 'number' || v instanceof Day).length, COUNTA: (...a) => a.flat().filter(v => !isBlank(v)).length, COUNTBLANK: (...a) => a.flat().filter(isBlank).length,
    PRODUCT: (...a) => nums(a).reduce((x, y) => x * y, 1),
    MEDIAN: (...a) => { const l = nums(a).sort((x, y) => x - y), m = l.length >> 1; return l.length ? l.length % 2 ? l[m] : (l[m - 1] + l[m]) / 2 : err('#NUM!', 'There are no numbers'); },
    STDEV: (...a) => { const l = nums(a); if (l.length < 2) err('#DIV/0!', 'Needs at least two numbers'); const m = avg(l); return Math.sqrt(sum(l.map(x => (x - m) ** 2)) / (l.length - 1)); },
    LARGE: min2((l, k) => nth(l, k, -1)), SMALL: min2((l, k) => nth(l, k, 1)),
    ROUND: each((v, d) => round(v, d, x => Math.round(x))), ROUNDUP: each((v, d) => round(v, d, Math.ceil)), ROUNDDOWN: each((v, d) => round(v, d, Math.floor)),
    INT: each(v => Math.floor(num(v))), ABS: each(v => Math.abs(num(v))), SQRT: each(v => num(v) < 0 ? err('#NUM!', 'No square root of a negative number') : Math.sqrt(num(v))),
    MOD: min2((a, b) => num(b) === 0 ? err('#DIV/0!', 'Dividing by zero') : num(a) - num(b) * Math.floor(num(a) / num(b))), POWER: min2((a, b) => num(a) ** num(b)),
    AND: (...a) => full(a).every(bool), OR: (...a) => full(a).some(bool), NOT: each(v => !bool(v)),
    SUMIF: min2((l, c, s) => sum(nums([ifs(s ?? l, [l, c])]))), COUNTIF: min2((l, c) => ifs(null, [l, c]).length), AVERAGEIF: min2((l, c, s) => avg(nums([ifs(s ?? l, [l, c])]))),
    SUMIFS: min3((s, ...c) => sum(nums([ifs(s, c)]))), COUNTIFS: min2((...c) => ifs(null, c).length), AVERAGEIFS: min3((s, ...c) => avg(nums([ifs(s, c)]))),
    MAXIFS: min3((s, ...c) => FN.MAX(ifs(s, c))), MINIFS: min3((s, ...c) => FN.MIN(ifs(s, c))),
    SUMPRODUCT: (...a) => { const l = a.map(arr); if (l.some(x => x.length !== l[0].length)) err('#VALUE!', 'The lists have different lengths'); const g = v => { ok(v); return typeof v === 'number' ? v : typeof v === 'boolean' && l.length === 1 ? +v : 0; }; return sum(l[0].map((_, i) => l.reduce((p, x) => p * g(x[i]), 1))); },
    CONCAT: (...a) => flat(a).map(str).join(''), TEXTJOIN: min3((d, skip, ...a) => (bool(skip) ? full(a) : flat(a)).map(str).join(str(d))),
    LEN: each(v => str(v).length), UPPER: each(v => str(v).toUpperCase()), LOWER: each(v => str(v).toLowerCase()), TRIM: each(v => str(v).trim().replace(/\s+/g, ' ')),
    LEFT: (v, k) => str(v).slice(0, k === undefined ? 1 : num(k)), RIGHT: (v, k) => { const c = k === undefined ? 1 : num(k); return c ? str(v).slice(-c) : ''; }, MID: min3((v, s, k) => str(v).substr(num(s) - 1, num(k))),
    TODAY: min0(() => new Day(isoToN(todayIso()))), DATE: min3((y, m, d) => new Day(Date.UTC(num(y), num(m) - 1, num(d)) / 864e5)),
    YEAR: datePart(d => d.getUTCFullYear()), MONTH: datePart(d => d.getUTCMonth() + 1), DAY: datePart(d => d.getUTCDate()), WEEKDAY: datePart(d => d.getUTCDay() + 1), DAYS: min2((a, b) => num(a) - num(b)),
    UNIQUE: (...a) => uniq(full(a)), COUNTUNIQUE: (...a) => uniq(full(a)).length, ROWS: v => v && v.ctx ? used(v.ctx) : arr(v).length,
    FIRST: (...a) => full(a)[0] ?? null, LAST: (...a) => full(a).at(-1) ?? null,
    INDEX: min2((l, i) => { const v = arr(l)[num(i) - 1]; return v === undefined ? err('#REF!', 'That position is outside the list') : ok(v); }),
    MATCH: min2((v, l) => { const x = one(v), i = arr(l).findIndex(y => !isBlank(y) && !(y instanceof Err) && compare(x, y) === 0); return i < 0 ? err('#N/A', 'Not found') : i + 1; }),
    XLOOKUP: min3((v, l, r, none) => { const x = one(v), i = arr(l).findIndex(y => !isBlank(y) && !(y instanceof Err) && compare(x, y) === 0); return i < 0 ? none === undefined ? err('#N/A', 'Not found') : none : ok(arr(r)[i] ?? null); }),
    FILTER: min2((l, c) => { const k = arr(c), a = arr(l); if (a.length !== k.length) err('#VALUE!', 'The lists have different lengths'); return a.filter((_, i) => bool(k[i])); })
  };
  /* ---------- streaks ----------
     A streak is how many periods in a row reached the goal: times (say 3) per period (say "week").
     The period we're in now can add to the streak but never breaks it, because it isn't over yet. */
  const STREAKS = { STREAK: s => s.now, BESTSTREAK: s => s.best, STREAKCOUNT: s => s.count, STREAKRATE: s => s.rate };
  function period(text) {
    const t = String(text).trim().toLowerCase().replace(/^(a|per|every|each) +/, ''), m = /^(\d+)( *days?)?$/.exec(t); if (m && +m[1] >= 1 && +m[1] <= 3650) return +m[1] === 1 ? 'day' : +m[1] === 7 && !m[2] ? 'week' : +m[1];
    return { d: 'day', day: 'day', days: 'day', daily: 'day', w: 'week', week: 'week', weeks: 'week', weekly: 'week', fortnight: 14, fortnightly: 14, m: 'month', month: 'month', months: 'month', monthly: 'month', y: 'year', year: 'year', years: 'year', yearly: 'year' }[t] || null;
  }
  const wordSet = t => new Set(String(t).split(',').map(w => w.trim().toLowerCase()).filter(Boolean));
  const dayOf = v => { v = plain(v); if (v instanceof Day) return v.n; if (typeof v !== 'string') return null; const d = parseDate(v) || api.dateInside?.(v); return d ? isoToN(d) : null; };
  function streak(book, dates, done, times, per, sum) {
    const P = period(per); if (!P) err('#VALUE!', 'The period can be "day", "week", "month", "year" or a number of days like "10 days"'); if (!(times > 0)) err('#VALUE!', 'The goal must be more than zero');
    const S = readSettings(book), no = wordSet(S.red_words), rest = wordSet(S.skip_words), today = isoToN(todayIso()), days = new Map(), plan = new Map();
    dates.forEach((d, i) => {
      const n = dayOf(d); if (n === null) return; let v = done ? done[i] : 1, skip = false, a = 0; const named = v && v.ctx; v = plain(v);
      if (v instanceof Err || isBlank(v)) a = 0; else if (typeof v === 'number') a = sum ? v : +(v > 0); else if (typeof v === 'boolean') a = +v; else if (typeof v === 'string') { const w = v.trim().toLowerCase(); if (rest.has(w)) skip = true; else a = +!(no.has(w) || !w); } else a = named ? +(used(v.ctx) > 0) : 1;
      if (n > today) { if (a > 0) plan.set(n, (plan.get(n) || 0) + a); return; }             // later dates are plans: they count once the day comes
      const x = days.get(n) || { a: 0, skip: false }; x.a += a; x.skip ||= skip; days.set(n, x);
    });
    const first = [...days].reduce((a, [n, x]) => x.a > 0 || x.skip ? Math.min(a, n) : a, today)   /* a goal starts on the first day that counts */, ws = S.week_starts === 'sunday' ? 3 : 4, ym = n => { const t = new Date(n * 864e5); return t.getUTCFullYear() * 12 + t.getUTCMonth(); };
    const at = P === 'day' ? n => n : P === 'week' ? n => Math.floor((n - ws) / 7) : P === 'month' ? ym : P === 'year' ? n => Math.floor(ym(n) / 12) : n => Math.floor((n - first) / P), got = new Map();
    for (const [n, x] of days) { const k = at(n), g = got.get(k) || { a: 0, skip: false }; g.a += x.a; g.skip ||= x.skip; got.set(k, g); }
    let run = 0, best = 0, met = 0, of = 0; const end = at(today), daily = P === 'day' || typeof P === 'number';
    for (let k = at(first); k <= end; k++) { const g = got.get(k), ok = !!g && g.a >= times - 1e-9; if (ok) { run++; met++; of++; } else if (k !== end && !(daily && g?.skip)) { run = 0; of++; } best = Math.max(best, run); }
    let planned = 0; for (const [n, a] of plan) if (at(n) === end) planned += a;
    return { plan, planned: +planned.toPrecision(12), now: run, best, count: +(got.get(end)?.a || 0).toPrecision(12), rate: of ? met / of : 0, met, of, times, per: P, days, at, got, today, first, reached: (got.get(end)?.a || 0) >= times, any: days.size > 0 };
  }

  const FUNCTIONS = [...Object.keys(STREAKS), ...Object.keys(FN), 'IF', 'IFS', 'IFERROR', 'PARENT', 'ROW'].sort();

  /* ---------- showing values ---------- */
  const dayFmt = new Intl.DateTimeFormat('en-AU', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  function show(v) {
    if (v === null || v === undefined) return '';
    if (Array.isArray(v)) return v.filter(x => !isBlank(x)).map(show).join(', ');
    if (v instanceof Err) return v.code;
    if (v instanceof Day) { const t = v.n * 864e5; return Math.abs(t) < 8e15 ? dayFmt.format(t).replace(/,/g, '') : '#NUM!'; }
    if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 1e15 ? v.toLocaleString('en-AU') : Math.abs(v) >= 1e15 || Math.abs(v) < 1e-4 ? String(+v.toPrecision(6)) : v.toLocaleString('en-AU', { maximumFractionDigits: 4 });
    return str(v);
  }

  /* ---------- keeping formulas right when things move ---------- */
  /* Rewrites A1-style references. fn(tabName|null, 'c'|'r', index, isEnd) -> new index, or null when deleted. */
  function rewrite(src, fn) {
    let T; try { T = lex(src); } catch (e) { return src; }
    let out = '', tab = null;
    const put = (o, end) => { const c = fn(tab, 'c', o.c, end, o), r = fn(tab, 'r', o.r, end, o); return c === null || r === null || c < 0 || r < 0 ? null : { ...o, c, r }; };
    for (let i = 0; i < T.length; i++) {
      const t = T[i];
      if (t.t === 'tab') { tab = tabOf(t.x); out += t.x; continue; }
      if (t.t === 'ref') {
        if (T[i + 1]?.x === ':' && T[i + 2]?.t === 'ref') {
          const a = put(splitRef(t.x), 0), b = put(splitRef(T[i + 2].x), 1); i += 2;
          out += a && b && a.c <= b.c && a.r <= b.r ? joinRef(a) + ':' + joinRef(b) : '#REF!';
        } else { const a = put(splitRef(t.x)); out += a ? joinRef(a) : '#REF!'; }
      } else if (t.t === 'cols') {
        const p = t.x.split(':').map((x, k) => { const abs = x[0] === '$' ? '$' : '', c = fn(tab, 'c', colNum(x.replace('$', '')), k, { ac: abs }); return c === null || c < 0 ? null : [abs, c]; });
        out += p[0] && p[1] && p[0][1] <= p[1][1] ? p.map(x => x[0] + colName(x[1])).join(':') : '#REF!';
      } else out += t.x;
      if (t.t !== 'ws') tab = null;
    }
    return out;
  }
  const translate = (src, dr, dc) => rewrite(src, (tab, ax, i, end, o) => ax === 'c' ? (o.ac ? i : i + dc) : (o.ar ? i : i + dr));
  const mover = (axis, at, count) => (ax, i, end) => {
    if (ax !== axis) return i;
    if (count > 0) return i >= at ? i + count : i;
    if (i < at) return i; if (i >= at - count) return i + count;
    return end === undefined ? null : end ? at - 1 : at;
  };
  /* Visit every sheet: fn(sheet, tpl, tabOrNull, parentCols) */
  function walk(book, fn) {
    const T = templates(book);
    const go = (sheet, tpl, tab) => { fn(sheet, tpl, tab); for (const col of colsOf(sheet, tpl)) for (const r of sheet.rows) { const v = r.cells[col.id]; if (isSheet(v)) go(v.s, layout(T, v.s, col), null); } };
    for (const t of book.tabs) go(t.sheet, null, t);
  }
  /* Visit every formula with the columns it can see: edit(text, cols, sheet, tpl) -> text */
  function eachFormula(book, edit) {
    const seen = new Set();
    walk(book, (sheet, tpl) => {
      const cols = colsOf(sheet, tpl);
      for (const c of cols) if (c.formula && !seen.has(c)) { seen.add(c); c.formula = edit(c.formula, cols, sheet, tpl); }
      for (const r of sheet.rows) for (const k in r.cells) { const v = r.cells[k]; if (typeof v === 'string' && v[0] === '=') r.cells[k] = edit(v, cols, sheet, tpl); }
    });
    const deep = cols => { for (const c of cols) { if (c.formula && !seen.has(c)) { seen.add(c); c.formula = edit(c.formula, cols, null, cols); } if (c.tpl) deep(c.tpl.cols); } };
    for (const t of book.tabs) deep(t.sheet.cols);
    walk(book, sheet => deep(sheet.cols));
  }
  /* owner is a Sheet (rows, own columns) or a template (shared columns) */
  function moved(book, owner, axis, at, count) {
    const mv = mover(axis, at, count), tab = pageFor(book, owner);
    eachFormula(book, (f, cols, sheet, tpl) => rewrite(f, (tn, ax, i, end) => {
      const hit = tn === null ? sheet === owner || (axis === 'c' && tpl === owner) : tab !== null && same(tn, tab);
      return hit ? mv(ax, i, end) : i;
    }));
  }
  /* Run any change to columns (add, delete, move, share) and keep A1 references on the same columns */
  function restructure(book, change) {
    const snap = () => { const m = new Map(); walk(book, (sh, tpl) => m.set(sh.id, colsOf(sh, tpl).map(c => ({ id: c.id, name: c.name })))); return m; };
    const before = snap(), out = change(), after = snap(), maps = new Map();
    const remap = id => {
      if (!maps.has(id)) { const a = before.get(id), b = after.get(id); maps.set(id, a && b && JSON.stringify(a) !== JSON.stringify(b) ? a.map(x => { let i = b.findIndex(y => y.id === x.id); return i < 0 ? b.findIndex(y => same(y.name, x.name)) : i; }) : null); }
      return maps.get(id);
    };
    eachFormula(book, (f, cols, sheet) => rewrite(f, (tn, ax, i, end) => {
      if (ax !== 'c') return i; const t = tn === null ? sheet : page(book, tn)?.sheet, m = t && remap(t.id);
      if (!m || i >= m.length) return i; if (m[i] >= 0) return m[i]; if (end === undefined) return null;
      for (let k = i; k >= 0 && k < m.length; k += end ? -1 : 1) if (m[k] >= 0) return m[k]; return null;
    }));
    return out;
  }
  /* Every column that sheets inside this column can have */
  function kidCols(book, col) { const T = templates(book), out = new Set([...(T.get(col.use)?.cols || []), ...(col.tpl?.cols || [])]); walk(book, (s, tpl) => { if (colsOf(s, tpl).includes(col)) for (const r of s.rows) { const v = r.cells[col.id]; if (isSheet(v)) for (const c of colsOf(v.s, layout(T, v.s, col))) out.add(c); } }); return [...out]; }
  function renameCol(book, col, name) {
    const old = col.name, cache = new Map(), kids = c => { if (!cache.has(c)) cache.set(c, kidCols(book, c)); return cache.get(c); };
    eachFormula(book, (f, cols) => {
      let T; try { T = lex(f); } catch (e) { return f; }
      let scope = null;
      for (let i = 0; i < T.length; i++) {
        const t = T[i];
        if (t.t === 'tab') { const p = page(book, tabOf(t.x)); scope = p ? colsOf(p.sheet, p.tpl) : []; continue; }
        if (t.t === 'br') {
          if (scope === null) scope = cols;
          const nm = t.x.slice(1, -1);
          if (!same(nm, '#all')) { const hit = scope.filter(k => same(k.name, nm)); if (hit.includes(col)) t.x = '[' + name + ']'; scope = T[i + 1]?.x === '.' ? [...new Set(hit.flatMap(kids))] : []; }
          if (T[i + 1]?.x === '.') { i++; continue; }
        }
        scope = null;
      }
      return T.map(t => t.x).join('');
    });
    const swap = f => f.replace(/\{([^{}:]+)((?::[^{}]+)?)\}/g, (a, n, x) => same(n, old) ? '{' + name + x + '}' : a), done = new Set(); walk(book, (s, tpl) => { const cs = colsOf(s, tpl); if (cs.includes(col)) for (const c of cs) if (c.fill && !done.has(c)) { done.add(c); c.fill = swap(c.fill); } });
    col.name = name; return old;
  }
  function renamePage(book, old, name) {
    eachFormula(book, f => { try { return lex(f).map(t => t.t === 'tab' && same(tabOf(t.x), old) ? tabText(name) : t.x).join(''); } catch (e) { return f; } });
  }

  /* ---------- structure changes ---------- */
  /* deep: this copy sits inside another copied sheet, so it keeps its own template link */
  function copyValue(v, deep) {
    if (!isSheet(v)) return v && typeof v === 'object' ? { ...v } : v;
    const s = v.s; return { s: { id: uid(), cols: structuredClone(s.cols), rows: s.rows.map(r => ({ ...copyRow(r, true), ...(r.o ? { o: r.o } : {}) })), ...(s.use ? { use: s.use } : {}), ...(deep && s.o ? { o: s.o } : {}) }, ...(v.t ? { t: v.t } : {}) };
  }
  const copyRow = (r, deep) => ({ id: uid(), cells: Object.fromEntries(Object.entries(r.cells).map(([k, v]) => [k, copyValue(v, deep)])) });
  const sheetsIn = (book, col) => { const out = []; walk(book, (s, tpl) => { if (colsOf(s, tpl).includes(col)) for (const r of s.rows) { const v = r.cells[col.id]; if (isSheet(v)) out.push(v.s); } }); return out; };
  /* Change a column's type without losing nested data */
  function setType(book, col, type, first) {
    if (col.type === type) return;
    if (type === 'sheet') {
      const list = sheetsIn(book, col).filter(s => !s.use); if (first?.use) { col.use = first.use; col.tpl = { cols: [] }; col.type = type; return; } if (first) list.unshift(...list.splice(list.indexOf(first), 1)); col.tpl = { cols: list.length ? structuredClone(list[0].cols) : [] };
      for (const s of list) absorb(s, col.tpl);
    } else if (col.type === 'sheet') {
      for (const s of sheetsIn(book, col)) if (!s.use) s.cols = [...structuredClone(col.tpl.cols), ...s.cols];
      delete col.tpl; delete col.use;
    }
    if (type !== 'formula') delete col.formula;
    col.type = type;
  }
  /* A sheet's own columns that match the template by name become the template's columns */
  function absorb(sheet, tpl) {
    const keep = [];
    for (const c of sheet.cols) {
      const t = tpl.cols.find(k => same(k.name, c.name));
      if (!t || (t.type === 'sheet') !== (c.type === 'sheet')) { if (tpl.cols.some(k => k.id === c.id)) { const id = uid(); for (const r of sheet.rows) if (c.id in r.cells) { r.cells[id] = r.cells[c.id]; delete r.cells[c.id]; } c.id = id; } keep.push(c); continue; }
      if (t.type === 'sheet') for (const r of sheet.rows) { const v = r.cells[c.id]; if (isSheet(v)) { v.s.cols = [...structuredClone(c.tpl.cols), ...v.s.cols]; absorb(v.s, t.tpl); } }
      if (t.id !== c.id) for (const r of sheet.rows) if (c.id in r.cells) { r.cells[t.id] = r.cells[c.id]; delete r.cells[c.id]; }
    }
    sheet.cols = keep;
  }

  /* Unnamed columns: made when someone types past the last column. They go by their letter. */
  function autoCol(cols, i = cols.length) { let nm = colName(i), k = 2; while (cols.some(c => same(c.name, nm))) nm = colName(i) + k++; return { ...newCol(nm), auto: true }; }
  /* Every sheet that shares this layout (a template, or a column's own shared columns) */
  function usersOf(book, tpl) { const out = []; walk(book, (s, t) => { if (t === tpl) out.push(s); }); return out; }
  /* Move a nested sheet's own columns into the layout it shares, so every sheet using that has them */
  function shareCols(book, tpl, sheet) { for (const c of sheet.cols) if (!tpl.cols.some(t => same(t.name, c.name))) tpl.cols.push(c); for (const s of usersOf(book, tpl)) absorb(s, tpl); }

  /* ---------- templates ---------- */
  const linkedValue = v => isSheet(v) ? { s: { id: uid(), o: v.s.id, cols: structuredClone(v.s.cols), rows: v.s.rows.map(linkedRow), ...(v.s.use ? { use: v.s.use } : {}) }, ...(v.t ? { t: v.t } : {}) } : copyValue(v);
  const linkedRow = r => ({ id: uid(), o: r.id, cells: Object.fromEntries(Object.entries(r.cells).map(([k, v]) => [k, linkedValue(v)])) });
  /* The sheet a template was made from follows it too */
  function tie(sheet, T) { T.rows.forEach((t, i) => { const r = sheet.rows[i]; if (!r) return; r.o = t.id; for (const k in t.cells) if (isSheet(t.cells[k]) && isSheet(r.cells[k])) { r.cells[k].s.o = t.cells[k].s.id; tie(r.cells[k].s, t.cells[k].s); } }); }
  /* Bring one sheet up to date with its template: was -> now. Cells changed on the sheet itself are left alone. */
  function follow(sheet, was, now, cols) {
    const at = new Map(); for (const r of sheet.rows) if (r.o && !at.has(r.o)) at.set(r.o, r.id);
    const flat = (r, own) => Object.fromEntries(Object.entries(r.cells).map(([k, v]) => [k, isSheet(v) ? { t: v.t, s: own ? (v.s.o ? '@' + v.s.o : '#' + v.s.id) : '@' + v.s.id } : v])), old = new Set(was.rows.map(r => r.id)), mine = new Map(), theirs = new Map(), before = new Map();
    const note = (rows, m, own) => { for (const r of rows) for (const v of Object.values(r.cells)) if (isSheet(v)) m.set(own ? (v.s.o ? '@' + v.s.o : '#' + v.s.id) : '@' + v.s.id, v); }; note(sheet.rows, mine, true); note(now.rows, theirs); note(was.rows, before);
    const rows = mergeRows(was.rows.filter(r => at.has(r.id)).map(r => ({ id: at.get(r.id), cells: flat(r) })), sheet.rows.map(r => ({ id: r.id, cells: flat(r, true) })), now.rows.filter(r => at.has(r.id) || !old.has(r.id)).map(r => ({ id: at.get(r.id) || '+' + r.id, cells: flat(r) })));
    const have = new Map(sheet.rows.map(r => [r.id, r]));
    sheet.rows = rows.map(m => { const r = have.get(m.id), o = r ? r.o : m.id.slice(1); return { id: r ? m.id : uid(), ...(o ? { o } : {}), cells: Object.fromEntries(Object.entries(m.cells).map(([k, v]) => { if (!v || typeof v.s !== 'string') return [k, v]; const x = mine.get(v.s) || linkedValue(theirs.get(v.s) || before.get(v.s)); return [k, { s: x.s, ...(v.t ? { t: v.t } : {}) }]; })) }; });
    if (cols) sheet.cols = mergeCols(was.cols, sheet.cols, now.cols);
    for (const [k, v] of theirs) if (before.has(k) && mine.has(k)) follow(mine.get(k).s, before.get(k).s, v.s, true);
  }
  /* before: Map of template id -> JSON from earlier. Runs again when one template sits inside another. */
  function propagate(book, before) {
    for (let n = 0; n < 5; n++) { let moved = false; for (const [id, T] of templates(book)) { const a = before.get(id), b = JSON.stringify(T); if (a === undefined || a === b) continue; before.set(id, b); moved = true; const was = JSON.parse(a); for (const s of usersOf(book, T)) if (!s.o) follow(s, was, T, false); } if (!moved) return; }
  }
  const fromTemplate = T => ({ id: uid(), cols: [], rows: T.rows.map(linkedRow), use: T.id });
  /* Switch a sheet to a template. Matching columns join up by name; anything extra stays on the sheet. */
  function link(sheet, was, T) { if (sheet === T) return; sheet.cols = [...(was ? structuredClone(was.cols) : []), ...sheet.cols]; absorb(sheet, T); sheet.use = T.id; }
  function linkCol(book, col, T) {
    const all = templates(book); for (const s of sheetsIn(book, col)) if (!s.use || s.use === col.use) link(s, layout(all, s, col), T);
    col.use = T.id; col.tpl = { cols: [] };
  }
  /* Make a template from a sheet. With every, the whole column it sits in switches to it. */
  function createTemplate(book, name, sheet, tpl, col, { every, rows }) {
    const T = newSheet(structuredClone(colsOf(sheet, tpl)), rows ? sheet.rows.slice(0, 1 + sheet.rows.findLastIndex(rowUsed)).map(r => copyRow(r)) : []), tab = book.tabs[2].sheet;
    if (!tab.cols.length) tab.cols.push(autoCol([])); while (tab.rows.length && !rowUsed(tab.rows.at(-1))) tab.rows.pop();
    tab.rows.push(newRow({ [tab.cols[0].id]: { s: T, t: name } }));
    if (every) linkCol(book, col, T); link(sheet, layout(templates(book), sheet, col), T); if (rows) tie(sheet, T); return T;
  }
  const templateList = book => { const out = [], t = book.tabs[2]; for (const r of t.sheet.rows) for (const c of t.sheet.cols) { const v = r.cells[c.id]; if (isSheet(v) && v.t) out.push({ name: v.t, T: v.s, row: r, col: c }); } return out; };
  /* When a template is deleted, the sheets that used it keep its columns as their own. before = templates(book) from earlier */
  function mend(book, before) {
    const now = templates(book), gone = [...before.keys()].filter(id => !now.has(id)); let count = 0; if (!gone.length) return 0;
    for (let again = true; again;) {
      again = false; const cols = new Set(), list = []; walk(book, (s, tpl) => { if (gone.includes(s.use)) list.push(s); for (const c of colsOf(s, tpl)) cols.add(c); });
      const deep = c => { if (gone.includes(c.use)) { c.tpl = { cols: structuredClone(before.get(c.use).cols) }; delete c.use; again = true; } if (c.tpl) c.tpl.cols.forEach(deep); }; const linked = [...cols].filter(c => gone.includes(c.use)); cols.forEach(deep);
      for (const s of list) { s.cols = [...structuredClone(before.get(s.use).cols), ...s.cols]; delete s.use; count++; again = true; }
      for (const c of linked) for (const s of sheetsIn(book, c)) if (!s.use) absorb(s, c.tpl);
    }
    return count;
  }

  /* ---------- text files ---------- */
  const fileName = s => String(s).replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[. ]+|[. ]+$/g, '').slice(0, 80).trim();
  const findFile = (book, name) => book.files.find(f => same(f.name, fileName(name)));
  function newFile(book, name, text = '') { const base = fileName(name) || 'Untitled'; let nm = base, k = 2; while (findFile(book, nm)) nm = `${base} ${k++}`; const f = { id: uid(), name: nm, text }; book.files.push(f); return f; }
  function fileCells(book, id) { const out = []; walk(book, (s, tpl) => { for (const r of s.rows) for (const c of colsOf(s, tpl)) if (r.cells[c.id]?.f === id) out.push([r, c]); }); return out; }
  /* Deleting a file leaves its name behind as plain text in the cells that linked to it */
  function dropFile(book, id) { const f = book.files.find(x => x.id === id); for (const [r, c] of fileCells(book, id)) r.cells[c.id] = r.cells[c.id].t || f.name; book.files = book.files.filter(x => x !== f); }

  /* ---------- filters, sorting and queries ---------- */
  const OPLIST = [['has', 'contains'], ['nothas', "doesn't contain"], ['eq', 'is'], ['ne', 'is not'], ['gt', 'is more than / after'], ['ge', 'is at least'], ['lt', 'is less than / before'], ['le', 'is at most'], ['last', 'in the last … days'], ['blank', 'is empty'], ['full', 'is not empty']];
  function test(v, op, text) {
    if (op === 'hide') { try { return !JSON.parse(text).includes(show(v)); } catch (e) { return true; } }
    if (Array.isArray(v) && v.length < 2) v = v[0] ?? null;
    if (op === 'blank') return isBlank(v) || !!(v.ctx && !v.t && !used(v.ctx)); if (op === 'full') return !test(v, 'blank');
    text = String(text ?? '').trim(); if (text === '') return true;
    if (op === 'has' || op === 'nothas') return deepText(v).toLowerCase().includes(text.toLowerCase()) === (op === 'has');
    if (v instanceof Err) return false;
    if (op === 'last') { const d = parseNum(text), t = isoToN(todayIso()); return v instanceof Day && d !== null && v.n <= t && v.n > t - d; }
    const p = parseInput(text, v instanceof Day ? 'date' : 'any'), w = p && p.d ? new Day(isoToN(p.d)) : p;
    if (isBlank(v)) return op === 'ne';
    if (Array.isArray(v)) v = show(v); else if (v.ctx) v = v.t || used(v.ctx);
    if (rank(v) !== rank(w)) { if (op === 'eq') return coll.compare(str(v), text) === 0; return op === 'ne' && coll.compare(str(v), text) !== 0; }
    const c = compare(v, w); return { eq: c === 0, ne: c !== 0, gt: c > 0, ge: c >= 0, lt: c < 0, le: c <= 0 }[op];
  }
  let calcNow = null;
  const deepText = v => v && v.ctx ? (v.t || '') + ' ' + v.ctx.sheet.rows.map(r => v.ctx.cols.map(c => deepText(calcNow.value(v.ctx, r, c))).join(' ')).join(' ') : show(v);
  const sorter = dir => (a, b) => { const x = isBlank(a) || a instanceof Err, y = isBlank(b) || b instanceof Err; if (x || y) return x - y; if (Array.isArray(a)) a = show(a); if (Array.isArray(b)) b = show(b); return dir * compare(a, b); };
  /* Row numbers to show for one sheet, after its filters and sorting. Stored rows never move. */
  function visible(calc, ctx) {
    calcNow = calc; const { rows } = ctx.sheet, view = ctx.sheet.view || {}, fs = (view.filters || []).map(f => ({ ...f, c: ctx.cols.find(c => c.id === f.col) })).filter(f => f.c);
    let ix = rows.map((_, i) => i);
    if (fs.length) ix = ix.filter(i => rowUsed(rows[i]) && fs.every(f => test(calc.value(ctx, rows[i], f.c), f.op, f.v)));
    const sc = view.sort && ctx.cols.find(c => c.id === view.sort.col);
    if (sc) { const s = sorter(view.sort.dir), val = new Map(ix.map(i => [i, calc.value(ctx, rows[i], sc)])); ix.sort((a, b) => s(val.get(a), val.get(b)) || a - b); }
    return ix;
  }
  /* Levels you can query below a sheet: [["Workout"],["Workout","Sets"]] */
  function levels(calc, ctx) {
    const out = [[]];
    const go = (ctxs, path) => {
      if (path.length > 7) return; const kids = new Map();
      for (const c of ctxs) for (const col of c.cols) {
        const k = col.name.toLowerCase(), e = kids.get(k) || { name: col.name, list: [], on: col.type === 'sheet' };
        e.on ||= col.type === 'sheet'; for (const r of c.sheet.rows) { const ch = calc.child(c, r, col); if (ch) { e.list.push(ch); e.on = true; } }
        kids.set(k, e);
      }
      for (const e of kids.values()) if (e.on) { out.push([...path, e.name]); if (e.list.length) go(e.list, [...path, e.name]); }
    };
    go([ctx], []); return out;
  }
  /* One flat table for a level: every nested row, joined to the rows it sits inside */
  function flatten(calc, ctx, level, rootName) {
    calcNow = calc; const cols = [], index = new Map(), rows = [];
    const add = (depth, col) => { const k = depth + '|' + col.name.toLowerCase(); if (!index.has(k)) { index.set(k, cols.length); cols.push({ key: k, name: col.name, depth, type: col.type }); } return index.get(k); };
    const seed = (cs, d) => { for (const c of cs) { if (d < level.length && same(c.name, level[d])) { const k = calc.T.get(c.use) || c.tpl; if (k) seed(k.cols, d + 1); } else add(d, c); } };
    seed(ctx.cols, 0);
    const go = (c, d, base, trail) => {
      for (const r of c.sheet.rows) {
        if (!rowUsed(r)) continue; const vals = base.slice(), here = [...trail, { sheet: c.sheet, row: r }]; let next = null;
        for (const col of c.cols) { if (d < level.length && same(col.name, level[d])) { next = calc.child(c, r, col); const t = r.cells[col.id]?.t; if (t) vals[add(d, { name: col.name, type: 'text' })] = t; } else vals[add(d, col)] = calc.value(c, r, col); }
        if (d === level.length) rows.push({ vals, trail: here }); else if (next) go(next, d + 1, vals, here);
      }
    };
    go(ctx, 0, [], []);
    const names = {}; for (const c of cols) (names[c.name.toLowerCase()] ||= []).push(c);
    for (const l of Object.values(names)) if (l.length > 1) for (const c of l) if (c.depth < level.length) c.name = (c.depth ? level[c.depth - 1] : rootName) + ' › ' + c.name;
    return { cols, rows };
  }
  function query(calc, ctx, q, rootName = '') {
    const t = flatten(calc, ctx, q.level || [], rootName), at = k => t.cols.findIndex(c => c.key === k);
    const fs = (q.filters || []).map(f => ({ ...f, i: at(f.col) })).filter(f => f.i >= 0);
    let rows = t.rows.filter(r => fs.every(f => test(r.vals[f.i] ?? null, f.op, f.v))), cols = t.cols; const total = rows.length;
    const g = at(q.group);
    if (g >= 0) {
      const m = at(q.of), how = q.how || 'count', groups = new Map();
      for (const r of rows) { const v = r.vals[g] ?? null, k = (v === null ? 9 : rank(v)) + show(v).toLowerCase(); if (!groups.has(k)) groups.set(k, { v, list: [] }); groups.get(k).list.push(r); }
      const f = { sum: FN.SUM, avg: l => { const x = nums([l]); return x.length ? avg(x) : null; }, max: l => nums([l]).length ? FN.MAX(l) : null, min: l => nums([l]).length ? FN.MIN(l) : null, count: l => l.filter(v => !isBlank(v)).length }[how];
      rows = [...groups.values()].map(o => ({ vals: [o.v, o.list.length, ...(m >= 0 ? [f(o.list.map(r => r.vals[m]).filter(v => v !== undefined && !(v instanceof Err)))] : [])], trail: null }));
      cols = [{ key: 'g', name: t.cols[g].name }, { key: 'n', name: 'Rows' }, ...(m >= 0 ? [{ key: 'm', name: { sum: 'Total', avg: 'Average', max: 'Highest', min: 'Lowest', count: 'Filled' }[how] + ' ' + t.cols[m].name }] : [])];
    }
    if (q.sort) { const i = cols.findIndex(c => c.key === q.sort.col), s = sorter(q.sort.dir); if (i >= 0) rows.sort((a, b) => s(a.vals[i], b.vals[i])); }
    return { cols, rows, total, fields: t.cols };
  }
  /* Plain text search through every level of every tab */
  function search(calc, book, text, limit = 200) {
    const want = text.trim().toLowerCase(), hits = []; if (!want) return hits;
    const go = (c, trail, where, tab) => {
      for (const r of c.sheet.rows) for (const col of c.cols) {
        if (hits.length >= limit) return; const v = calc.value(c, r, col), here = [...trail, { sheet: c.sheet, row: r, col }];
        if (v && v.t && v.t.toLowerCase().includes(want)) hits.push({ tab, trail: here, where, col: col.name, text: v.t });
        const f = r.cells[col.id]?.f && book.files.find(x => x.id === r.cells[col.id].f), ln = f && f.text.split('\n').find(l => l.toLowerCase().includes(want)); if (ln) hits.push({ tab, trail: here, where, col: show(v), text: ln.trim().slice(0, 160), file: f.id });
        if (v && v.ctx) go(v.ctx, here, [...where, v.t || label(calc, c, r) + ' › ' + col.name], tab);
        else if (show(v).toLowerCase().includes(want)) hits.push({ tab, trail: here, where, col: col.name, text: show(v), row: label(calc, c, r) });
      }
    };
    for (const t of book.tabs) go(calc.ctx(t.sheet, null), [], [t.name], t); return hits;
  }
  const label = (calc, ctx, row) => { for (const c of ctx.cols) { const v = calc.value(ctx, row, c); if (!isBlank(v) && !(v.ctx && !v.t)) return show(v); } return 'Row ' + (ctx.sheet.rows.indexOf(row) + 1); };

  /* ---------- reading a backup safely: keeps only fields we know, gives fresh ids where they clash ---------- */
  function clean(data) {
    if (!data || !Array.isArray(data.tabs) || !data.tabs.length) throw new Error('This file is not a nested spreadsheet backup.');
    const seen = new Set(), id = x => { const v = typeof x === 'string' && /^[\w-]{1,60}$/.test(x) && !/^(__proto__|constructor|prototype)$/.test(x) && !seen.has(x) ? x : uid(); seen.add(v); return v; };
    const okId = x => typeof x === 'string' && /^[\w-]{1,60}$/.test(x);
    /* A graph kept with a streak goal: see graphs.js */
    const graphOf = x => { const t = (v, n) => String(v ?? '').slice(0, n), one = (v, l) => l.includes(v) ? v : l[0]; return { id: okId(x.id) ? x.id : uid(), path: (Array.isArray(x.path) ? x.path : []).slice(0, 8).map(p => t(p, 200)), f: t(x.f, 1000), how: one(x.how, ['sum', 'max', 'min', 'avg', 'count']), per: one(x.per, ['week', 'day', 'month', 'year']), kind: one(x.kind, ['bar', 'line']), ...(x.only ? { only: t(x.only, 200) } : {}), ...([3, 12].includes(x.span) ? { span: x.span } : {}), ...(x.name ? { name: t(x.name, 200) } : {}) }; };
    const T = ['any', 'text', 'number', 'date', 'check', 'formula', 'sheet'];
    const col = (c, map) => { const o = { id: '', name: String(c?.name ?? 'Column').replace(/[[\]]/g, '').slice(0, 200) || 'Column', type: T.includes(c?.type) ? c.type : 'any' }; o.id = typeof c?.id === 'string' && /^[\w-]{1,60}$/.test(c.id) && !/^(__proto__|constructor|prototype)$/.test(c.id) && ![...map.values()].includes(c.id) ? c.id : uid(); map.set(c?.id, o.id); if (c?.auto === true) o.auto = true; if (typeof c?.fill === 'string' && c.fill) o.fill = c.fill.slice(0, 200); if (c?.w > 0) o.w = Math.min(900, Math.max(60, +c.w)); if (o.type === 'formula') o.formula = String(c.formula ?? ''); if (o.type === 'sheet') { if (shells.has(c.use)) o.use = shells.get(c.use).id; const m = new Map(); o.tpl = { cols: (Array.isArray(c.tpl?.cols) ? c.tpl.cols : []).map(x => col(x, m)) }; Object.defineProperty(o.tpl, 'map', { value: m }); } return o; };
    const shells = new Map();   // templates first, so sheets that use them can find their columns
    if (data.v >= 4) for (const r of data.tabs[2]?.sheet?.rows || []) for (const v of Object.values(r?.cells || {})) if (v?.s?.id && !shells.has(v.s.id)) shells.set(v.s.id, { id: id(v.s.id), src: v.s, cols: [], map: new Map() });
    for (const x of shells.values()) x.cols = (Array.isArray(x.src.cols) ? x.src.cols : []).map(c => col(c, x.map));
    const sheet = (s, tpl, depth, shell) => {
      if (depth > 60) throw new Error('This file nests sheets too deeply.');
      const map = shell ? shell.map : new Map(tpl ? tpl.map : []), own = shell ? shell.cols : (Array.isArray(s?.cols) ? s.cols : []).map(c => col(c, map)), all = [...(tpl ? tpl.cols : []), ...own];
      const o = { id: shell ? shell.id : id(s?.id), cols: own, rows: (Array.isArray(s?.rows) ? s.rows : []).map(r => { const cells = {}; for (const [k, v] of Object.entries(r?.cells || {})) { const c = all.find(x => x.id === map.get(k)); if (c) { const w = val(v, c, depth); if (w !== undefined) cells[c.id] = w; } } return { id: id(r?.id), ...(okId(r?.o) ? { o: r.o } : {}), cells }; }) };
      if (!shell && shells.has(s?.use)) o.use = shells.get(s.use).id;
      if (okId(s?.o)) o.o = s.o;
      const v = s?.view; if (v && typeof v === 'object') { o.view = { filters: (Array.isArray(v.filters) ? v.filters : []).filter(f => map.has(f?.col) && (f.op === 'hide' || OPLIST.some(x => x[0] === f.op))).map(f => ({ col: map.get(f.col), op: f.op, v: String(f.v ?? '') })) }; if (v.sort && map.has(v.sort.col)) o.view.sort = { col: map.get(v.sort.col), dir: v.sort.dir < 0 ? -1 : 1 }; const k = v.streak; if (k && map.has(k.date) && (!k.col || map.has(k.col)) && +k.times > 0 && period(k.per)) o.view.streak = { date: map.get(k.date), ...(k.col ? { col: map.get(k.col) } : {}), times: +k.times, per: String(k.per), ...(k.sum ? { sum: true } : {}) }; }
      return o;
    };
    const fids = new Map(), files = []; for (const f of Array.isArray(data.files) ? data.files : []) { let nm = fileName(f?.name ?? '') || 'Untitled', k = 2; const b = nm; while (files.some(x => same(x.name, nm))) nm = `${b} ${k++}`; const o = { id: id(f?.id), name: nm, text: String(f?.text ?? '') }; fids.set(f?.id, o.id); files.push(o); }
    const val = (v, c, depth) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && isFinite(v)) ? v : v && typeof v.d === 'string' && parseDate(v.d) ? { d: parseDate(v.d) } : v && fids.has(v.f) ? { f: fids.get(v.f), ...(typeof v.t === 'string' && v.t ? { t: v.t.slice(0, 2000) } : {}) } : v && v.s ? { s: sheet(v.s, shells.get(v.s.use) || (c.type === 'sheet' ? c.tpl : null), depth + 1, shells.get(v.s.id)?.src === v.s ? shells.get(v.s.id) : null), ...(typeof v.t === 'string' && v.t ? { t: v.t.slice(0, 2000) } : {}) } : undefined;
    const names = [];
    return upgrade({ v: [2, 3, 4, 5, 6].includes(data.v) ? data.v : 1, files, ...(Array.isArray(data.streaks) ? { streaks: data.streaks.filter(k => k && okId(k.sheet) && okId(k.date) && (!k.col || okId(k.col)) && +k.times > 0 && period(k.per)).map(k => ({ id: id(k.id), sheet: k.sheet, date: k.date, ...(k.col ? { col: k.col } : {}), times: +k.times, per: String(k.per), ...(k.sum ? { sum: true } : {}), ...(typeof k.name === 'string' && k.name ? { name: k.name.slice(0, 200) } : {}), ...(Array.isArray(k.graphs) && k.graphs.length ? { graphs: k.graphs.slice(0, 50).filter(x => x && typeof x === 'object').map(graphOf) } : {}) })) } : {}), tabs: data.tabs.map(t => { let nm = String(t?.name ?? 'Sheet').slice(0, 80) || 'Sheet', k = 2, b = nm; while (names.some(x => same(x, nm))) nm = b + ' ' + k++; names.push(nm); return { id: id(t?.id), name: nm, sheet: sheet(t?.sheet, null, 0) }; }) });
  }

  /* ---------- repeating earlier entries ---------- */
  /* Recent rows worth repeating, newest first. Rows that differ only by date or nested contents count once. */
  function repeats(calc, ctx, max = 8) {
    const d = ctx.cols.find(c => c.type === 'date'), when = r => { const v = d && calc.value(ctx, r, d); return v instanceof Day ? v.n : -Infinity; };
    const rows = ctx.sheet.rows.filter(rowUsed).map((r, i) => [r, when(r), i]).sort((a, b) => (b[1] > a[1]) - (b[1] < a[1]) || b[2] - a[2]), seen = new Set(), out = [];
    for (const [row] of rows) {
      const words = [], inside = [], names = []; let date = '';
      for (const c of ctx.cols) { const raw = row.cells[c.id]; if (isBlank(raw)) continue; const v = calc.value(ctx, row, c); if (raw.d || c.type === 'date') date ||= show(v); else if (v && v.ctx) { if (v.t) names.push(v.t); inside.push(gist(calc, v.ctx)); } else words.push(typeof v === 'boolean' ? c.name + (v ? ' ✓' : ' ✗') : show(v)); }
      const plain = w => w.replace(/\d{1,4}[-./_ ]\d{1,2}[-./_ ]\d{1,4}/g, '*'); const key = plain(words.join('|') || names.join('|') || inside.join('|')).toLowerCase(); if (!key || seen.has(key)) continue; seen.add(key);
      out.push({ row, title: [...words, ...names].join(' · ') || inside.join(' · '), note: [words.length + names.length ? inside.filter(Boolean).join(' · ') : '', date].filter(Boolean).join(' · ') }); if (out.length >= max) break;
    }
    return out;
  }
  function gist(calc, c) { const col = c.cols.find(k => k.type !== 'formula' && c.sheet.rows.some(r => typeof r.cells[k.id] === 'string')) || c.cols[0]; return col ? [...new Set(c.sheet.rows.map(r => calc.value(c, r, col)).filter(v => !isBlank(v) && !v.ctx).map(show))].slice(0, 4).join(', ') : ''; }
  /* A copy of a row, nested sheets included, dated today. to - from keeps A1 formulas lined up. */
  function repeatRow(cols, row, from, to) {
    const r = copyRow(row), today = { d: todayIso() };
    for (const c of cols) { const v = r.cells[c.id]; if (v && v.d || (c.type === 'date' && !(typeof v === 'string' && v[0] === '='))) r.cells[c.id] = today; else if (typeof v === 'string' && v[0] === '=') r.cells[c.id] = translate(v, to - from, 0); }
    return r;
  }

  /* ---------- Settings: a sheet the app reads. [name, default, allowed values or [min, max]] ---------- */
  const SW = ['off', 'on'];
  const SETTINGS = [['theme', 'dark', ['dark', 'light', 'auto']], ['cell_coords', 'off', SW], ['column_names', 'on', SW], ['formula_bar', 'off', SW], ['gridlines', 'on', SW], ['cell_height', 40, 20, 120], ['cell_width', 150, 60, 400], ['font_size', 16, 10, 32], ['font', 'mono', ['mono', 'sans']], ['sheet_contents', 'off', SW], ['preview_pane', 'off', SW], ['green_words', 'true, yes, on, done, pass', 'words'], ['red_words', 'false, no, off, failed, overdue', 'words'], ['yellow_words', 'maybe, pending, todo, in progress', 'words'], ['fit_columns', 'phone', ['phone', 'on', 'off']], ['template_updates', 'everything', ['everything', 'columns']], ['shortcuts', 'Shortcuts', 'link'], ['help', 'Help.md', 'link'], ['special_colour', 'blue', ['blue', 'purple', 'orange', 'pink', 'none']], ['suggestions', 'on', SW], ['repeat_dates', 'today', ['today', 'next', 'same']], ['new_files', 'headings', ['headings', 'checklist', 'empty', 'copy']], ['week_starts', 'monday', ['monday', 'sunday']], ['skip_words', 'rest, skip, sick, holiday', 'words'], ['reminder', 'off', 'time']];
  /* Checks a typed setting: the value to store, or null when it isn't allowed */
  function setting(i, text) {
    const [, , a, b] = SETTINGS[i]; if (a === 'link') return null; if (a === 'words') return String(text ?? '').split(',').map(w => w.trim()).filter(Boolean).join(', ').slice(0, 500) || 'none';
    let t = String(text ?? '').trim().toLowerCase();
    if (a === 'time') { const m = /^(\d{1,2})(?:[:.](\d{2}))? *([ap])?\.?(?:m\.?)?$/.exec(t); if (!m) return ['off', 'no', 'none', 'false', ''].includes(t) ? 'off' : null; const h = m[3] ? +m[1] % 12 + (m[3] === 'p' ? 12 : 0) : +m[1]; return h > 23 || +(m[2] || 0) > 59 || (m[3] && (+m[1] > 12 || !+m[1])) ? null : String(h).padStart(2, '0') + ':' + (m[2] || '00'); }
    if (Array.isArray(a)) { if (a === SW) t = { true: 'on', 1: 'on', yes: 'on', false: 'off', 0: 'off', no: 'off' }[t] || t; return a.includes(t) ? t : null; }
    const n = parseNum(t); return n !== null && n >= a && n <= b ? Math.round(n) : null;
  }
  function readSettings(book) { const s = book.tabs[1].sheet, o = {}; SETTINGS.forEach(([k], i) => { const v = s.rows[i].cells.v; o[k] = v === 'on' ? true : v === 'off' ? false : v; }); return o; }
  /* Settings and Shortcuts are rebuilt from their lists each time, keeping only the values */
  function table(id, name, heads, list, check, says, old) {
    const had = new Map((old?.sheet.rows || []).map(r => { const [a, b] = old.sheet.cols.map(c => r.cells[c.id]); return [a, b]; })), ws = id === 'shortcuts' ? [190, 170, 420] : [190, 300, 280];
    return { id, name, sheet: { id: id + '-sheet', cols: ['k', 'v', 'o'].map((c, i) => ({ id: c, name: heads[i], type: 'any', w: ws[i] })), rows: list.map((x, i) => ({ id: 'set-' + x[0], cells: { k: x[0], v: had.has(x[0]) ? check(i, had.get(x[0])) ?? x[1] : x[1], o: says(x) } })) } };
  }
  const settingsTab = old => table('settings', 'Settings', ['setting', 'value', 'allowed'], SETTINGS, setting, ([k, , a, b]) => Array.isArray(a) ? a.join(' | ') : a === 'words' ? 'any words, with commas' : a === 'link' ? 'double-click to open' : a === 'time' ? 'off, or 20:00 (Android app)' : a + ' to ' + b, old);

  /* ---------- Shortcuts: [action, default keys, what it does]. Ctrl also means Cmd on a Mac. ---------- */
  const KEYS = [['menu', 'Ctrl+K', 'Open the menu'], ['back', 'Escape', 'Back to the previous sheet'], ['home', 'Alt+Home', 'Go to Home'], ['settings', 'Ctrl+,', 'Open Settings'], ['help', 'F1', 'Open Help'], ['search', 'Ctrl+F', 'Search everything'], ['query', 'Alt+Q', 'Query this sheet'],
    ['previous_sheet', 'Alt+PageUp', 'Previous sheet in the same column'], ['next_sheet', 'Alt+PageDown', 'Next sheet in the same column'], ['open', 'Ctrl+Enter', 'Open the sheet in a cell, or put one there'], ['insert_template', 'Alt+T', 'Insert a template'], ['new_text_file', 'Alt+N', 'Put a text file in the cell'],
    ['repeat', 'Alt+R', 'Repeat an earlier entry'], ['today', 'Ctrl+;', "Enter today's date"], ['copy_above', "Ctrl+'", 'Copy the cell above'], ['fill_down', 'Ctrl+D', 'Fill down'], ['undo', 'Ctrl+Z', 'Undo'], ['redo', 'Ctrl+Y', 'Redo'], ['select_all', 'Ctrl+A', 'Select everything'], ['select_row', 'Shift+Space', 'Select the row'], ['select_column', 'Ctrl+Space', 'Select the column'],
    ['bold', 'Ctrl+B', 'Text files: bold'], ['italic', 'Ctrl+I', 'Text files: italic'], ['preview', 'Ctrl+E', 'Text files: preview'], ['today_entry', 'Alt+Enter', "Go to today's entry, or start it"], ['fill_next', 'Alt+Down', 'Fill in the suggested next value'], ['streaks', 'Alt+S', 'Streaks for this sheet']];
  const NAMED = 'Escape Enter Tab Space Home End PageUp PageDown Insert Delete Backspace Up Down Left Right'.split(' ');
  /* "ctrl + shift+k" -> "Ctrl+Shift+K"; null when it can't be a shortcut */
  function combo(text) {
    const t = String(text ?? '').trim(); if (/^(none|off|-)$/i.test(t)) return 'none'; const plus = /\+\s*\+$/.test(t), p = (plus ? t.replace(/\+\s*\+$/, '') : t).split('+').map(x => x.trim()); if (plus) p.push('+'); let key = p.pop() || '', c = false, a = false, s = false;
    for (const m of p) if (/^(ctrl|control|cmd|command|meta)$/i.test(m)) c = true; else if (/^(alt|option|opt)$/i.test(m)) a = true; else if (/^shift$/i.test(m)) s = true; else return null;
    key = key.replace(/^arrow/i, '').replace(/^esc$/i, 'Escape').replace(/^return$/i, 'Enter').replace(/^del$/i, 'Delete'); const nm = NAMED.find(n => same(n, key)); if (nm) key = nm; else if (/^f([1-9]|1[0-2])$/i.test(key)) key = key.toUpperCase(); else if ([...key].length === 1) key = key.toUpperCase(); else return null;
    if (!c && !a && !/^(Escape|Insert|F\d+)$/.test(key) && !(s && /^(Space|F\d+)$/.test(key))) return null;      // plain keys are for typing and moving about
    if (c && !a && !s && /^[WTNCVXR]$/.test(key)) return null;                                                      // the browser keeps these, and copy and paste stay put
    return (c ? 'Ctrl+' : '') + (a ? 'Alt+' : '') + (s ? 'Shift+' : '') + key;
  }
  const shortcutsTab = old => table('shortcuts', 'Shortcuts', ['action', 'keys', 'what it does'], KEYS, (i, t) => combo(t), x => x[2], old);
  const readKeys = book => new Map(KEYS.map(([k], i) => [book.tabs[3].sheet.rows[i].cells.v, k]).filter(([v]) => v !== 'none'));

  const HELP = () => `# Help

This page can't be edited. Keyboard shortcuts can: open **Settings**, then **Shortcuts**.

## Getting around
- **Enter** or a double-click opens a sheet or text file. On a phone, tap the cell twice.
- **Escape** goes back to the sheet you came from.
- Shaded cells hold a sheet. Underlined cells hold a text file.
- Type on a cell to name it. The name is separate from the sheet inside.
- On Home, cells that say \`Settings\`, \`Templates\`, \`Text files\`, \`Streaks\`, \`Shortcuts\` or \`Help.md\` open those pages. Delete one and type it again to get it back.

## Typing
- \`today\`, \`yesterday\` or \`28 Dec\` in a date column makes a date.
- \`ideas.md\` makes a text file, or links one you already have.
- \`/\` lists your templates. \`Push /work\` makes a sheet named Push from the Workout template.
- \`=\` starts a formula. Start with \`'\` to keep something as plain text.
- **Up** and **Down** pick a suggestion, then **Tab** or **Enter** takes it.
- **Tab** moves right, **Enter** moves down, **F2** edits, **Delete** clears.

## Daily entries
- **Today** in the bottom strip goes to today's entry, or starts one. It shows on sheets that have dates.
- A new entry gets today's date, and names with a date in them move on: after \`27-12-26.md\` comes \`28-12-26.md\`. Numbered names (\`Week 3\`) and cycles (Push, Pull, Legs) carry on too.
- New text files start with the headings of the last one. Change that with \`new_files\` in Settings: \`checklist\` also brings its tasks, unticked.
- **Repeat** copies an earlier row and moves its dates on. Set which date it uses with \`repeat_dates\`.

## Streaks
- Choose **Streaks** in the menu on any sheet with dates. Pick what counts and a goal, such as 3 times a week or 5 times a month.
- **Track** keeps the streak in the bottom strip and adds it to the **Streaks** page on Home.
- On the Streaks page, select a habit to see its calendar. Press **Enter** to change its goal, type to rename it, or **Delete** to stop tracking it.
- In the Android app, set \`reminder\` in Settings to a time such as \`20:00\` for a nudge when goals are still open.
- **Graphs**: select a habit on the Streaks page and choose **Add graph**. Pick the level to read from, such as Gym > Session > Exercise, then type a formula that is worked out on every row there: \`Reps\`, \`Reps * Weight\`, or by column letter \`B * C\`.
- Each result is added up per day, week, month or year. You can also show the highest, lowest, average or number of rows, or only rows that mention something, such as one exercise.
- Entries dated after today are plans. They count once the day comes.
- The week, month or day you're in now never breaks a streak, because it isn't over yet.
- Ticks, notes, sheets and most words count as done. Blanks, unticked boxes and your \`red_words\` don't.
- For daily goals, a day marked with one of your \`skip_words\` (such as \`rest\`) neither adds to a streak nor breaks it.
- The same thing as formulas, for any cell:
- \`=STREAK([Date],[Done],3,"week")\`: how many weeks in a row had at least 3.
- \`=STREAK(Gym![Date],Gym![Workout],5,"month")\`: from another page.
- \`=STREAK([Date],[Pages],20,"day","sum")\`: adds up numbers instead of counting entries.
- \`BESTSTREAK\` is the longest run, \`STREAKCOUNT\` is how many so far this period, and \`STREAKRATE\` is the share of periods that reached the goal. They take the same things.
- Periods can be day, week, month, year or a number of days, such as \`"10 days"\`.

## Filling in patterns
- Select a cell and drag the small square at its corner to carry on a series: dates, numbers, dated names, \`Week 3\`, weekdays. Double-click the square to fill down as far as the column beside it.
- One number on its own is copied. Select two or more to set the step.
- An empty cell shows a faint suggestion when the cells above make a pattern. **Alt+Down** fills it in.

## Names from other cells
In a column's options, **Name new entries** takes a pattern:
- \`{Date:DD-MM-YY}.md\`: a text file named after this row's Date.
- \`{Date} {Workout}\`: made from two other columns.
- \`Week {#}\`: the row number. \`{today}\` and \`{sheet}\` work too.
- Dates can use YYYY, YY, MMMM, MMM, MM, M, DD, D, dddd and ddd.
- Press **Enter** on an empty cell in that column to make it.

## Templates
- **Create template** saves a sheet's columns and what is in its cells.
- Changing a template changes every sheet that uses it. Cells you have changed on a sheet yourself stay as they are.
- To keep old entries exactly as they were, set \`template_updates\` to \`columns\` in Settings. Then only column changes carry through.
- Deleting a template leaves the sheets that used it as they are.

## Columns and rows
- A column can have a name, a type (text, number, date, checkbox, formula or sheet), a sort and a filter. Click its name, or use the menu.
- Sorting and filtering only change what you see. Rows stay in their real order.
- To insert, duplicate or delete rows, select them and use the menu.

## Formulas
- \`=A1+B2\`, \`=SUM(C1:C9)\`, \`=SUM(C:C)\`: cells, ranges and whole columns, as in Excel.
- \`=[Sets]*[Reps]\`: columns by name, in the same row.
- \`=SUM([Workout].[Reps])\`: total a column inside this row's nested sheet. Add more names to go deeper.
- \`=SUM([Workout].[Sets]*[Workout].[Reps])\`: multiply row by row inside, then total.
- \`=MAX([#All].[Workout].[Weight])\`: the same, across every row of this sheet.
- \`=SUM(Gym![Workout].[Reps])\`: across every row of another page on Home, by its name.
- \`=SUMIFS([Workout].[Reps],[Workout].[Exercise],"Bench press")\`: only rows that match.
- \`=PARENT([Date])\`: a value from the row this sheet sits in.

## All functions
${FUNCTIONS.join(', ')}
`;
  const templatesTab = () => ({ id: 'templates', name: 'Templates', sheet: newSheet([newCol('A', 'sheet', { w: 240, auto: true })]) });

  /* ---------- Home. A plain cell there that says Settings or Templates opens that tab. ---------- */
  function home(pages, old) {
    const S = newCol('A', 'sheet', { w: 240, auto: true });
    return { v: 6, streaks: [], tabs: [{ id: uid(), name: 'Home', sheet: newSheet([S], [...pages.map(([t, s]) => newRow({ [S.id]: { s, t } })), ...['Settings', 'Templates', 'Text files', 'Streaks'].map(x => newRow({ [S.id]: x }))]) }, settingsTab(old?.tabs[1]), templatesTab(), shortcutsTab(old?.tabs[3])], files: [] };
  }
  /* Version 1 kept pages as tabs. Version 2 had Page and Sheet columns, and sheets had no names of their own. */
  function upgrade(book) { const files = Array.isArray(book.files) ? book.files : []; const goals = book.streaks; book = raise(book); book.files = files; book.streaks = Array.isArray(goals) ? goals : book.streaks || []; return book; }
  function raise(book) {
    if (book.v === 1) { const [first, ...rest] = book.tabs; book = home([first, ...rest].map(t => [t.name, t.sheet])); nameSheets(book); return book; }
    if (book.v === 2) {
      const h = book.tabs[0]; book = { v: 3, tabs: [h] }; const [P, S] = h.sheet.cols;
      if (P && S && P.name === 'Page' && S.name === 'Sheet' && S.type === 'sheet') {
        const plan = h.sheet.rows.every(r => { const p = r.cells[P.id], v = r.cells[S.id]; return isBlank(p) || isBlank(v) || (isSheet(v) && ['string', 'number'].includes(typeof p) && String(p)[0] !== '='); });
        if (plan) { for (const r of h.sheet.rows) { const p = r.cells[P.id]; if (isBlank(p)) continue; const v = r.cells[S.id]; r.cells[S.id] = isSheet(v) ? { ...v, t: String(p) } : p; delete r.cells[P.id]; } restructure(book, () => h.sheet.cols.shift()); S.name = 'A'; S.auto = true; S.w = 240; }
      }
      nameSheets(book);
    }
    if (book.v === 3) {
      const h = book.tabs[0].sheet; if (!h.cols.length) h.cols.push(newCol('A', 'sheet', { w: 240, auto: true }));
      if (!h.rows.some(r => Object.values(r.cells).some(v => typeof v === 'string' && same(v, 'Settings')))) h.rows.push(newRow({ [h.cols[0].id]: 'Settings' }));
      book.v = 4;
    }
    if (book.v === 4) {
      const h = book.tabs[0].sheet, col = h.cols[0] || (h.cols.push(newCol('A', 'sheet', { w: 240, auto: true })), h.cols[0]), says = x => h.rows.some(r => Object.values(r.cells).some(v => typeof v === 'string' && same(v, x)));
      while (h.rows.length && !rowUsed(h.rows.at(-1))) h.rows.pop(); for (const x of ['Templates', 'Text files']) if (!says(x)) h.rows.push(newRow({ [col.id]: x })); book.v = 5;
    }
    if (book.v === 5) {
      /* Streaks were a page of formulas and one goal per sheet. Now they are one list, shown on a protected page. */
      const goals = [], h = book.tabs[0].sheet, add = g => { if (!goals.some(x => x.sheet === g.sheet && x.col === g.col && x.date === g.date)) goals.push({ id: ('k' + g.sheet + (g.col || '')).slice(0, 40), ...g }); }, p = page(book, 'Streaks');
      if (p?.row && colsOf(p.sheet, p.tpl).map(c => c.name).join() === 'Habit,Goal,Streak,Best,This period,Goals met') {
        const f = p.sheet.cols[2]?.id, found = p.sheet.rows.filter(rowUsed).map(r => { const m = /^=STREAK\((.+?)!\[([^\]]+)\],(?:.+?!\[([^\]]+)\])?,([\d.]+),"([^"]+)"(,"sum")?\)$/.exec(r.cells[f] || ''), q = m && page(book, m[1].replace(/^'|'$/g, '').replace(/''/g, "'")); if (!q) return null; const cs = colsOf(q.sheet, q.tpl), d = cs.find(c => same(c.name, m[2])), c = m[3] && cs.find(x => same(x.name, m[3])); return d && (!m[3] || c) ? { sheet: q.sheet.id, date: d.id, ...(c ? { col: c.id } : {}), times: +m[4], per: m[5], ...(m[6] ? { sum: true } : {}) } : null; });
        if (found.every(Boolean)) { found.forEach(add); p.row.cells[p.col.id] = 'Streaks'; }
      }
      walk(book, sh => { const k = sh.view?.streak; if (k) { add({ sheet: sh.id, date: k.date, ...(k.col ? { col: k.col } : {}), times: k.times, per: String(k.per), ...(k.sum ? { sum: true } : {}) }); delete sh.view.streak; } });
      if (!h.rows.some(r => Object.values(r.cells).some(v => typeof v === 'string' && same(v, 'Streaks')))) { while (h.rows.length && !rowUsed(h.rows.at(-1))) h.rows.pop(); h.rows.push(newRow({ [h.cols[0].id]: 'Streaks' })); }
      book.streaks = goals; book.v = 6;
    }
    book.tabs = [book.tabs[0], settingsTab(book.tabs[1]), book.tabs[2] || templatesTab(), shortcutsTab(book.tabs[3])]; return book;
  }
  /* Older sheets showed a summary of their contents. Keep that text as their name so nothing goes blank. */
  function nameSheets(book) { const calc = new Calc(book), todo = []; const go = c => { for (const r of c.sheet.rows) for (const col of c.cols) { const ch = calc.child(c, r, col); if (ch) { if (!r.cells[col.id].t) todo.push([r.cells[col.id], gist(calc, ch)]); go(ch); } } }; go(calc.ctx(book.tabs[0].sheet, null)); for (const [v, t] of todo) if (t) v.t = t; }

  /* ---------- the example ---------- */
  function sample() {
    const ex = newCol('Exercise', 'text', { w: 170 }), ty = newCol('Set type', 'text', { w: 120 }), se = newCol('Sets', 'number', { w: 80 }), re = newCol('Reps', 'number', { w: 80 }), kg = newCol('Weight', 'number', { w: 95 });
    const vol = newCol('Volume', 'formula', { formula: '=[Sets]*[Reps]*[Weight]', w: 100 });
    const D = newCol('Date', 'date', { w: 160 }), W = newCol('Workout', 'sheet', { w: 160 }); const tpl = newSheet([ex, ty, se, re, kg, vol]); W.use = tpl.id;
    const TV = newCol('Total volume', 'formula', { formula: '=SUM([Workout].[Volume])', w: 145 }), BB = newCol('Heaviest', 'formula', { formula: '=MAX([Workout].[Weight])', w: 105 }), DA = newCol('Days ago', 'formula', { formula: '=IF([Date]="","",TODAY()-[Date])', w: 115 });
    const plan = [[13, 'Push', [['Bench press', 'Warm-up', 2, 10, 40], ['Bench press', 'Working', 3, 8, 60], ['Overhead press', 'Working', 3, 8, 35], ['Dips', 'To failure', 2, 12, 0]]], [11, 'Pull', [['Deadlift', 'Working', 3, 5, 100], ['Barbell row', 'Working', 3, 8, 55], ['Pull-up', 'To failure', 3, 7, 0]]], [9, 'Legs', [['Squat', 'Warm-up', 2, 8, 50], ['Squat', 'Working', 4, 6, 85], ['Romanian deadlift', 'Working', 3, 8, 70]]], [6, 'Push', [['Bench press', 'Working', 3, 8, 62.5], ['Bench press', 'Drop set', 1, 12, 45], ['Overhead press', 'Working', 3, 8, 37.5]]], [4, 'Pull', [['Deadlift', 'Working', 3, 5, 105], ['Barbell row', 'Working', 4, 8, 55]]], [3, 'Rest', ''], [1, 'Push', [['Bench press', 'Warm-up', 2, 10, 40], ['Bench press', 'Working', 4, 6, 65], ['Dips', 'To failure', 3, 11, 0]]]];
    const t0 = isoToN(todayIso());
    const rows = plan.map(([ago, s, list]) => newRow({ [D.id]: { d: nToIso(t0 - ago) }, [W.id]: typeof list === 'string' ? s : { t: s, s: { ...newSheet([], list.map(l => newRow({ [ex.id]: l[0], [ty.id]: l[1], [se.id]: l[2], [re.id]: l[3], [kg.id]: l[4] }))), use: tpl.id } } }));
    const M = newCol('Measure', 'text', { w: 270 }), V = newCol('Result', 'any', { w: 240 });
    const st = [['Days trained in the last 7 days', '=COUNTIFS(Gym![Date],">"&(TODAY()-7),Gym![Workout],"<>Rest")'], ['Best bench press', '=MAXIFS(Gym![Workout].[Weight],Gym![Workout].[Exercise],"Bench press")'], ['Total volume lifted', '=SUM(Gym![Workout].[Volume])'], ['Exercises done', '=UNIQUE(Gym![Workout].[Exercise])']];
    const book = home([['Gym', newSheet([D, W, TV, BB, DA], rows)], ['Stats', newSheet([M, V], st.map(([a, b]) => newRow({ [M.id]: a, [V.id]: b })))]]);
    const t = book.tabs[2].sheet; t.rows.push(newRow({ [t.cols[0].id]: { s: tpl, t: 'Workout' } })); return book;
  }
  const blankBook = () => home([]);
  const keepSettings = (book, old) => { book.tabs[1] = settingsTab(old.tabs[1]); book.tabs[3] = shortcutsTab(old.tabs[3]); return book; };
  const api = { lex, lexWords, parseNum, dayOf, streak, period, tabText, uid, newCol, newRow, newSheet, isSheet, isBlank, colsOf, same, Day, Err, Calc, parse, parseInput, inputText, parseDate, todayIso, nToIso, colName, show, used, rowUsed, rewrite, translate, moved, restructure, renameCol, renamePage, page, upgrade, repeats, repeatRow, deep: (calc, v) => { calcNow = calc; return deepText(v); }, walk, copyValue, copyRow, setType, absorb, autoCol, shareCols, usersOf, templates, templateList, fromTemplate, linkedRow, propagate, three, KEYS, combo, readKeys, HELP, link, linkCol, createTemplate, mend, fileName, findFile, newFile, fileCells, dropFile, kidCols, layout, sheetsIn, OPLIST, visible, levels, query, search, label, gist, clean, sample, blankBook, keepSettings, SETTINGS, setting, readSettings, FUNCTIONS };
  return api;
})();
if (typeof module !== 'undefined') module.exports = Engine;
