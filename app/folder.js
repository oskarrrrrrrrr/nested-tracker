/* Folder: turns a workbook into ordinary files and back, so people can read their data without the app.

   Home.csv                         the first sheet
   Home/Gym.csv                     a sheet inside a cell on Home. A sheet's own nested sheets sit in the folder named after it
   Home/Gym/2026-12-15 Push.csv     ...and so on, to any depth
   Notes/ideas.md                   text files
   Templates.csv, Settings.csv      the other two tabs
   structure.json                   only what a CSV can't say: column types, column formulas, widths, filters, template links

   A cell that holds a sheet or text file is written as a link: [Push](Gym/2026-12-15 Push.csv) */
const Folder = (() => {
  const E = typeof Engine !== 'undefined' ? Engine : (require('./series.js'), require('./engine.js'));
  const q = s => /[",\n\r]/.test(s) || s !== s.trim() ? '"' + s.replace(/"/g, '""') + '"' : s;
  const toCsv = rows => rows.map(r => r.map(q).join(',')).join('\n') + '\n';
  function parseCsv(t) {
    const rows = [[]]; let s = '', qd = false; t = t.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/\n$/, '');
    for (let i = 0; i < t.length; i++) { const c = t[i]; if (qd) { if (c === '"') { if (t[i + 1] === '"') { s += c; i++; } else qd = false; } else s += c; } else if (c === '"' && s === '') qd = true; else if (c === ',') { rows.at(-1).push(s); s = ''; } else if (c === '\n') { rows.at(-1).push(s); s = ''; rows.push([]); } else s += c; }
    rows.at(-1).push(s); return rows;
  }
  const safe = s => E.fileName(s) || 'Sheet';
  const dirOf = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '';

  const README = `# Your spreadsheet, as files

Everything here opens in any text editor or spreadsheet program.

- **Home.csv** is the first sheet.
- A sheet inside a cell is its own .csv file, in the folder named after the sheet it sits in.
  For example, Home/Gym.csv is the Gym cell on Home, and the workouts inside it are in Home/Gym/.
- In a .csv, a cell like [Push](Gym/2026-12-15 Push.csv) is a link to the sheet it holds.
- **Notes/** has your text files.
- **Templates.csv**, **Settings.csv** and **Shortcuts.csv** are the app's other sheets. **Help.md** explains how it all works.
- **structure.json** holds column types, column formulas, widths and filters. The app still opens the folder without it.

Columns with a formula for every row are written as their results. Change those formulas in structure.json or in the app.
To load changes, use Files and backup > Open a folder in the app's menu.
`;

  function toFiles(book) {
    const out = new Map(), calc = new E.Calc(book), T = E.templates(book), where = new Map(), taken = new Set(['readme.md', 'help.md', 'structure.json']), sheets = {};
    const claim = (dir, name, ext) => { let p = dir + name + ext, k = 2; while (taken.has(p.toLowerCase())) p = `${dir}${name} (${k++})${ext}`; taken.add(p.toLowerCase()); return p; };
    const notes = new Map(book.files.map(f => [f.id, claim('Notes/', safe(f.name), '.md')]));
    /* name every sheet first, so links and template references can point at them */
    const name = (ctx, row) => { let date = ''; for (const c of ctx.cols) { const v = row.cells[c.id]; if (v && v.d) { date = v.d; break; } } return date; };
    const place = (ctx, path) => {
      where.set(ctx.sheet, path); const dir = path.slice(0, -4) + '/';
      for (const row of ctx.sheet.rows) for (const c of ctx.cols) { const ch = calc.child(ctx, row, c); if (ch) place(ch, claim(dir, safe([name(ctx, row), row.cells[c.id].t || E.gist(calc, ch) || 'Row ' + (ctx.sheet.rows.indexOf(row) + 1)].filter(Boolean).join(' ')), '.csv')); }
    };
    const roots = book.tabs.map((t, i) => { const p = ['Home', 'Settings', 'Templates', 'Shortcuts'][i] + '.csv'; taken.add(p.toLowerCase()); return [calc.ctx(t.sheet, null), p]; }); roots.forEach(([c, p]) => place(c, p));
    const colDef = c => { const o = { id: c.id, name: c.name, type: c.type }; if (c.w) o.width = c.w; if (c.auto) o.unnamed = true; if (c.formula) o.formula = c.formula; if (c.fill) o.pattern = c.fill; if (c.use && T.has(c.use)) o.template = where.get(T.get(c.use)); if (c.tpl && c.tpl.cols.length) o.columns = c.tpl.cols.map(colDef); return o; };
    const cell = (ctx, row, c, dir) => {
      const raw = row.cells[c.id], over = c.type === 'formula' && c.formula;
      if (E.isSheet(raw)) return `[${raw.t || ''}](${where.get(raw.s).slice(dir.length)})`;
      if (raw && raw.f) { const p = notes.get(raw.f); return p ? `[${raw.t || p.slice(6)}](${p})` : raw.t || ''; }
      if (E.isBlank(raw)) { if (!over) return ''; const v = calc.value(ctx, row, c); return v instanceof E.Day ? E.nToIso(v.n) : typeof v === 'number' ? String(v) : E.show(v); }
      if (over && !(typeof raw === 'string' && raw[0] === '=')) return raw.d ? `=DATE(${raw.d.split('-').map(Number)})` : typeof raw === 'string' ? '="' + raw.replace(/"/g, '""') + '"' : '=' + E.inputText(raw);
      return E.inputText(raw);
    };
    const write = ctx => {
      const path = where.get(ctx.sheet), s = ctx.sheet, o = { id: s.id }; if (s.use && T.has(s.use)) { const t = T.get(s.use); o.template = where.get(t); if (s.rows.some(r => r.o)) o.templateRows = s.rows.map(r => r.o ? t.rows.findIndex(x => x.id === r.o) : -1); } o.columns = s.cols.map(colDef); if (s.view && (s.view.sort || s.view.filters?.length)) o.view = s.view; sheets[path] = o;
      out.set(path, toCsv([ctx.cols.map(c => c.name), ...s.rows.map(r => ctx.cols.map(c => cell(ctx, r, c, dirOf(path))))]));
      for (const row of s.rows) for (const c of ctx.cols) { const ch = calc.child(ctx, row, c); if (ch) write(ch); }
    };
    roots.forEach(([c]) => write(c)); for (const f of book.files) out.set(notes.get(f.id), f.text);
    out.set('README.md', README); out.set('Help.md', E.HELP()); out.set('structure.json', JSON.stringify({ app: 'nested-spreadsheet', version: 1, sheets, streaks: book.streaks || [] }, null, 1)); return out;
  }

  /* files: Map of path -> text. Works with hand-made folders too: only Home.csv is needed. */
  function fromFiles(given) {
    const homes = [...given.keys()].filter(p => /(^|\/)Home\.csv$/i.test(p)).sort((a, b) => a.length - b.length); if (!homes.length) throw new Error('There is no Home.csv in there, so this is not a spreadsheet folder.');
    const top = dirOf(homes[0]), files = new Map(), real = new Map(); for (const [p, t] of given) if (p.startsWith(top)) { const k = p.slice(top.length); files.set(k, t); real.set(k.normalize('NFC').toLowerCase(), k); }
    const find = p => real.get(String(p).normalize('NFC').toLowerCase());
    let S = {}, goals; const sj = find('structure.json'); if (sj) { let j; try { j = JSON.parse(files.get(sj)); } catch (e) { throw new Error('structure.json has a mistake in it: ' + e.message); } goals = j?.streaks; for (const [k, v] of Object.entries(j?.sheets || {})) if (v && typeof v === 'object') S[find(k) || k] = v; }
    const ids = new Map(), idFor = p => { if (!ids.has(p)) ids.set(p, typeof S[p]?.id === 'string' ? S[p].id : E.uid()); return ids.get(p); };
    const tplId = p => { const k = p && find(p); return k ? idFor(k) : undefined; };
    const colOf = d => { const c = { id: typeof d?.id === 'string' ? d.id : E.uid(), name: String(d?.name ?? 'Column'), type: String(d?.type || 'any') }; if (d.width) c.w = d.width; if (d.unnamed) c.auto = true; if (d.formula) c.formula = String(d.formula); if (d.pattern) c.fill = String(d.pattern); if (c.type === 'sheet') { c.tpl = { cols: (Array.isArray(d.columns) ? d.columns : []).map(colOf) }; const u = tplId(d.template); if (u) c.use = u; } return c; };
    const parsed = new Map(), table = p => { if (!parsed.has(p)) parsed.set(p, parseCsv(files.get(p))); return parsed.get(p); };
    /* match the header row to known columns by name; anything new becomes a column of this sheet */
    const own = new Map(), columns = (path, shared) => {
      if (!own.has(path)) { const mine = (Array.isArray(S[path]?.columns) ? S[path].columns : []).map(colOf), left = [...shared, ...mine]; for (const h of table(path)[0]) { const i = left.findIndex(c => E.same(c.name, h)); if (i >= 0) left.splice(i, 1); else if (h.trim()) mine.push(E.newCol(h.trim())); } own.set(path, mine); }
      return own.get(path);
    };
    const notes = [], noteIds = new Map(); for (const [p, t] of files) if (/^notes\/.+\.md$/i.test(p) || (/\.md$/i.test(p) && !/^(readme|help)\.md$/i.test(p))) { const id = E.uid(); noteIds.set(p, id); notes.push({ id, name: p.replace(/^notes\//i, '').replace(/\.md$/i, ''), text: t }); }
    const users = [], byId = new Map(), loaded = new Set(), load = (path, shared, stack) => {
      const tp = S[path]?.template && find(S[path].template); if (tp && files.has(tp) && tp !== path) shared = columns(tp, []);
      const mine = columns(path, shared), pool = [...shared, ...mine], [head, ...lines] = table(path), cols = head.map(h => { const i = pool.findIndex(c => E.same(c.name, h)); return i < 0 ? null : pool.splice(i, 1)[0]; });
      const sheet = { id: loaded.has(path) ? E.uid() : idFor(path), cols: loaded.has(path) ? structuredClone(mine) : mine, rows: [] }; loaded.add(path); if (tp && files.has(tp) && tp !== path) sheet.use = idFor(tp); if (S[path]?.view) sheet.view = S[path].view; if (sheet.use) users.push([sheet, S[path].templateRows]); byId.set(sheet.id, sheet);
      for (const line of lines) {
        const cells = {}; line.forEach((text, i) => {
          const c = cols[i]; if (!c || text === '') return; const m = /^\[([\s\S]*)\]\((.+\.(csv|md))\)$/i.exec(text), to = m && (find(dirOf(path) + m[2]) || find(m[2]));
          if (to && m[3].toLowerCase() === 'md' && noteIds.has(to)) { const nm = to.replace(/^notes\//i, ''); cells[c.id] = { f: noteIds.get(to), ...(m[1] && m[1] !== nm ? { t: m[1] } : {}) }; return; }
          if (to && m[3].toLowerCase() === 'csv' && !stack.includes(to)) { cells[c.id] = { s: load(to, c.type === 'sheet' ? c.tpl.cols : [], [...stack, to]), ...(m[1] ? { t: m[1] } : {}) }; return; }
          if (c.type === 'formula' && c.formula && text[0] !== '=') return;
          const v = E.parseInput(text, c.type === 'sheet' || c.type === 'formula' ? 'any' : c.type); if (v !== undefined) cells[c.id] = v;
        });
        sheet.rows.push({ id: E.uid(), cells });
      }
      return sheet;
    };
    const tab = (name, id) => { const p = find(name + '.csv'); return p ? { id, name, sheet: load(p, [], [p]) } : null; };
    const tpl = tab('Templates', 'templates'), blank = E.blankBook(), book = { v: goals ? 6 : 5, ...(goals ? { streaks: goals } : {}), files: notes, tabs: [tab('Home', E.uid()), tab('Settings', 'settings') || blank.tabs[1], tpl || blank.tabs[2], tab('Shortcuts', 'shortcuts') || blank.tabs[3]] };
    for (const [s, at] of users) if (Array.isArray(at)) s.rows.forEach((r, i) => { const t = byId.get(s.use)?.rows[at[i]]; if (t) r.o = t.id; });
    return E.clean(book);
  }

  /* ---------- .zip ---------- */
  const TABLE = Uint32Array.from({ length: 256 }, (_, i) => { for (let k = 0; k < 8; k++) i = i & 1 ? 0xEDB88320 ^ (i >>> 1) : i >>> 1; return i; });
  const crc = b => { let c = -1; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  function zip(files, folder) {
    const enc = new TextEncoder(), parts = [], dir = []; let at = 0; const d = new Date(), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1, date = d.getFullYear() - 1980 << 9 | d.getMonth() + 1 << 5 | d.getDate();
    const rec = (sig, f) => { const b = new Uint8Array(f.reduce((a, [n]) => a + n, 4)), v = new DataView(b.buffer); v.setUint32(0, sig, true); let i = 4; for (const [n, x] of f) { n === 2 ? v.setUint16(i, x, true) : v.setUint32(i, x, true); i += n; } return b; };
    for (const [p, text] of files) {
      const name = enc.encode(folder + '/' + p), data = enc.encode(text), c = crc(data), common = [[2, 0x800], [2, 0], [2, time], [2, date], [4, c], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
      dir.push(rec(0x02014b50, [[2, 20], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, at]]), name); const h = rec(0x04034b50, [[2, 20], ...common]); parts.push(h, name, data); at += h.length + name.length + data.length;
    }
    const size = dir.reduce((a, b) => a + b.length, 0); return new Blob([...parts, ...dir, rec(0x06054b50, [[2, 0], [2, 0], [2, files.size], [2, files.size], [4, size], [4, at], [2, 0]])], { type: 'application/zip' });
  }
  async function unzip(buf) {
    const b = new Uint8Array(buf), v = new DataView(b.buffer, b.byteOffset, b.length), dec = new TextDecoder(), out = new Map(); let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('That is not a .zip file.');
    let p = v.getUint32(e + 16, true), total = 0; for (let n = v.getUint16(e + 10, true); n--;) {
      if (v.getUint32(p, true) !== 0x02014b50) throw new Error('That .zip file is damaged.'); const how = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), at = v.getUint32(p + 42, true), name = dec.decode(b.subarray(p + 46, p + 46 + nl)).replace(/\\/g, '/');
      p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true); if (!wanted(name)) continue;
      const s = at + 30 + v.getUint16(at + 26, true) + v.getUint16(at + 28, true); let data = b.subarray(s, s + size);
      if (how === 8) { const r = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), bits = []; for (;;) { const x = await r.read(); if (x.done) break; total += x.value.length; if (total > 2e8) { r.cancel(); throw new Error('That .zip file is too big.'); } bits.push(x.value); } data = new Uint8Array(await new Blob(bits).arrayBuffer()); }
      else if (how) throw new Error('That .zip file uses a compression this app cannot read.');
      out.set(name, dec.decode(data));
    }
    return out;
  }
  const wanted = p => /\.(csv|md)$|(^|\/)structure\.json$/i.test(p) && !/(^|\/)(__MACOSX\/|\.)/.test(p);
  return { toFiles, fromFiles, zip, unzip, wanted, parseCsv };
})();
if (typeof module !== 'undefined') module.exports = Folder;
