'use strict';
// Éléments de mise en page des classeurs d'analyse : bannière, pastilles de chiffres, tableau de données, tableaux
// d'analyse à formules vivantes, graphiques et notes. Tout suit les couleurs du parti.
const { Workbook, serial, colName, cellRef, quote } = require('./workbook');

const C = {
  navy: '003B70', blue: '00529B', gold: 'FFCC00', green: '607C1D', ink: '16202B', muted: '6B7280', line: 'D9DEE5',
  soft: 'F4F6F9', goldSoft: 'FFF6CC', blueSoft: 'E6EEF7', greenSoft: 'EAF3DA', red: 'B42318', redSoft: 'FDECEA', orange: '9A5200', orangeSoft: 'FFF0E0', white: 'FFFFFF',
};
const PALETTE = [C.navy, C.blue, C.gold, C.green, '7A1F3D', '8FB8E8', 'C9A400', 'A3BF5E'];

const S = {
  banner: { font: { size: 22, bold: true, color: C.white }, fill: C.navy, align: { h: 'left', v: 'center', indent: 1 } },
  bannerSub: { font: { italic: true, size: 10, color: C.muted }, border: { top: 'thick:FFCC00' }, align: { h: 'left', v: 'center', indent: 1 } },
  section: { font: { bold: true, size: 12, color: C.navy }, fill: C.blueSoft, border: { bottom: 'medium:00529B' }, align: { h: 'left', v: 'center', indent: 1 } },
  th: { font: { bold: true, size: 10, color: C.white }, fill: C.navy, border: { bottom: 'medium:FFCC00' }, align: { h: 'left', v: 'center', wrap: true, indent: 1 } },
  thRight: { font: { bold: true, size: 10, color: C.white }, fill: C.navy, border: { bottom: 'medium:FFCC00' }, align: { h: 'right', v: 'center', wrap: true, indent: 1 } },
  td: { border: { bottom: 'thin:E5E7EB' }, align: { h: 'left', v: 'center', indent: 1 } },
  tdWrap: { border: { bottom: 'thin:E5E7EB' }, align: { h: 'left', v: 'top', wrap: true, indent: 1 } },
  total: { font: { bold: true, color: C.navy }, fill: C.soft, border: { top: 'thin:003B70', bottom: 'medium:003B70' }, align: { h: 'left', v: 'center', indent: 1 } },
  note: { font: { size: 10, color: C.muted }, align: { h: 'left', v: 'top', wrap: true, indent: 1 } },
  bullet: { font: { size: 11, color: C.ink }, align: { h: 'left', v: 'center', wrap: true, indent: 1 } },
  link: { font: { color: C.blue, underline: true, size: 10 }, align: { h: 'left', v: 'center', indent: 1 } },
};
const tdNum = (numFmt) => ({ border: { bottom: 'thin:E5E7EB' }, align: { h: 'right', v: 'center', indent: 1 }, numFmt });
const totalNum = (numFmt) => ({ ...S.total, align: { h: 'right', v: 'center', indent: 1 }, numFmt });

const TONES = { navy: C.navy, green: C.green, red: C.red, gold: 'C9A400', blue: C.blue };

/** Bannière du haut + ligne de contexte + liens vers les autres feuilles */
function banner(ws, { title, subtitle, links = [], from = 'B', to = 'M' }) {
  ws.merge(`${from}2:${to}3`, title, S.banner);
  ws.height(2, 24).height(3, 24);
  ws.merge(`${from}4:${to}4`, subtitle, S.bannerSub);
  ws.height(4, 22);
  let col = 2;
  for (const [text, target] of links) {
    ws.link(cellRef(5, col), target, text, S.link);
    col += 2;
  }
  ws.height(5, 20);
}

/** Pastilles de chiffres : label, gros chiffre, note. items : { label, value, format, note, tone } */
function tiles(ws, row, items, { perRow = 4, span = 3, first = 2 } = {}) {
  items.forEach((item, i) => {
    const line = Math.floor(i / perRow);
    const c = first + (i % perRow) * span;
    const r = row + line * 4;
    const top = TONES[item.tone] || C.navy;
    const edge = { top: `thick:${top}`, right: 'thick:FFFFFF' };
    const a = colName(c);
    const b = colName(c + span - 1);
    ws.merge(`${a}${r}:${b}${r}`, item.label, { font: { bold: true, size: 9, color: C.muted }, fill: C.soft, border: edge, align: { h: 'left', v: 'center', indent: 1, wrap: true } });
    ws.merge(`${a}${r + 1}:${b}${r + 1}`, item.value, { font: { bold: true, size: 26, color: top }, fill: C.soft, border: { right: 'thick:FFFFFF' }, align: { h: 'left', v: 'center', indent: 1 }, numFmt: item.format || '#,##0' });
    ws.merge(`${a}${r + 2}:${b}${r + 2}`, item.note || '', { font: { size: 9, color: C.muted }, fill: C.soft, border: { right: 'thick:FFFFFF' }, align: { h: 'left', v: 'top', indent: 1, wrap: true } });
    ws.height(r, 22).height(r + 1, 40).height(r + 2, 30).height(r + 3, 8);
  });
  return row + Math.ceil(items.length / perRow) * 4;
}

function section(ws, row, text, from = 'B', to = 'M') {
  ws.merge(`${from}${row}:${to}${row}`, text, S.section);
  ws.height(row, 24);
  return row + 1;
}

/** Constats : une phrase par ligne, calculées à partir des données */
function insights(ws, row, lines, from = 'B', to = 'M') {
  let r = section(ws, row, 'Ce qu’il faut retenir', from, to);
  for (const line of lines) {
    ws.merge(`${from}${r}:${to}${r}`, `•  ${line}`, S.bullet);
    ws.height(r, 22);
    r += 1;
  }
  return r + 1;
}

/**
 * Feuille « Données » : un tableau Excel (filtres, lignes alternées), figé sous les titres.
 * columns : { key, label, width, type: 'text' | 'long' | 'int' | 'num' | 'pct' | 'date' | 'datetime', rules? }
 * Renvoie de quoi viser les colonnes dans les formules des autres feuilles.
 */
function dataSheet(wb, { name = 'Données', title, subtitle, columns, rows, tableName = 'Donnees', tab = C.blue, exportedAt }) {
  const ws = wb.sheet(name, { tab, grid: true });
  const headerRow = 4;
  const first = headerRow + 1;
  const last = Math.max(first, headerRow + rows.length);
  ws.merge(`A1:${colName(Math.max(columns.length, 6))}1`, title, { font: { size: 16, bold: true, color: C.navy }, align: { v: 'center', indent: 1 } });
  ws.height(1, 28);

  columns.forEach((col, i) => {
    const c = i + 1;
    ws.width(c, col.width || 16);
    ws.set({ r: headerRow, c }, col.label, col.type === 'int' || col.type === 'num' || col.type === 'pct' ? S.thRight : S.th);
  });
  ws.height(headerRow, 32);

  const formats = { int: '#,##0', num: '#,##0.0', pct: '0.0%', date: 'dd/mm/yyyy', datetime: 'dd/mm/yyyy hh:mm' };
  rows.forEach((row, k) => {
    const r = first + k;
    columns.forEach((col, i) => {
      let v = row[col.key];
      if (col.type === 'date' || col.type === 'datetime') v = typeof v === 'string' ? serial(v) : v;
      if (col.formula) v = { f: col.formula(r, (key) => colName(columns.findIndex((x) => x.key === key) + 1)), v: v ?? '' };
      const numeric = ['int', 'num', 'pct', 'date', 'datetime'].includes(col.type);
      const style = col.type === 'long'
        ? { align: { h: 'left', v: 'top', wrap: true, indent: 1 }, border: { bottom: 'thin:E5E7EB' } }
        : { align: { h: numeric ? (col.type === 'date' || col.type === 'datetime' ? 'center' : 'right') : 'left', v: 'center', indent: numeric ? 0 : 1 }, border: { bottom: 'thin:E5E7EB' }, ...(formats[col.type] ? { numFmt: formats[col.type] } : {}) };
      ws.set({ r, c: i + 1 }, v ?? null, style);
    });
  });
  const range = `A${headerRow}:${colName(columns.length)}${last}`;
  ws.table(tableName, range, 'TableStyleLight1');
  ws.freeze(headerRow, 0);

  columns.forEach((col, i) => {
    const letter = colName(i + 1);
    for (const rule of col.rules || []) ws.rule(`${letter}${first}:${letter}${last}`, rule);
  });

  const ref = (key) => {
    const i = columns.findIndex((c) => c.key === key);
    if (i < 0) throw new Error(`Colonne inconnue : ${key}`);
    const letter = colName(i + 1);
    return `${quote(name)}!$${letter}$${first}:$${letter}$${last}`;
  };
  ws.set('A2', { f: `"Lignes affichées : "&SUBTOTAL(103,${colName(1)}${first}:${colName(1)}${last})&" sur ${rows.length}"`, v: `Lignes affichées : ${rows.length} sur ${rows.length}` }, { font: { size: 10, color: C.muted }, align: { indent: 1 } });
  if (subtitle) ws.set('A3', subtitle, { font: { size: 10, italic: true, color: C.muted }, align: { indent: 1 } });
  if (exportedAt) {
    ws.set('G2', 'Exporté le', { font: { size: 10, color: C.muted }, align: { h: 'right' } });
    ws.set('H2', exportedAt, { font: { size: 10, bold: true, color: C.navy }, numFmt: 'dd/mm/yyyy', align: { h: 'left', indent: 1 } });
  }
  return { ws, name, first, last, ref, count: rows.length };
}

/**
 * Tableau d'analyse : une ligne par catégorie, avec le nombre (formule COUNTIF sur la feuille Données), la part et une barre.
 * Renvoie { next, labelRef, valueRef, labels, values } pour brancher un graphique.
 */
function countBy(ws, { row, col = 2, title, labelHeader, categories, dataRef, total, barColor = '8FB8E8', cat }) {
  const c = col;
  let r = row;
  ws.merge(`${colName(c)}${r}:${colName(c + 3)}${r}`, title, S.section);
  ws.height(r, 24);
  r += 1;
  ws.set({ r, c }, labelHeader, S.th);
  ws.set({ r, c: c + 1 }, 'Nombre', S.thRight);
  ws.set({ r, c: c + 2 }, 'Part', S.thRight);
  ws.set({ r, c: c + 3 }, '', S.th);
  ws.height(r, 24);
  r += 1;
  const start = r;
  const sum = categories.reduce((n, x) => n + x.count, 0);
  categories.forEach((x) => {
    const a = `${colName(c)}${r}`;
    ws.set({ r, c }, x.label, S.td);
    const formula = x.other ? `MAX(0,${total.ref}-SUM(${colName(c + 1)}${start}:${colName(c + 1)}${r - 1}))` : `COUNTIF(${dataRef},${a})`;
    ws.set({ r, c: c + 1 }, { f: formula, v: x.count }, tdNum('#,##0'));
    ws.set({ r, c: c + 2 }, { f: `IFERROR(${colName(c + 1)}${r}/${total.ref},0)`, v: total.value ? x.count / total.value : 0 }, tdNum('0.0%'));
    ws.set({ r, c: c + 3 }, null, S.td);
    r += 1;
  });
  const end = r - 1;
  ws.set({ r, c }, 'Total', S.total);
  ws.set({ r, c: c + 1 }, { f: `SUM(${colName(c + 1)}${start}:${colName(c + 1)}${end})`, v: sum }, totalNum('#,##0'));
  ws.set({ r, c: c + 2 }, { f: `IFERROR(${colName(c + 1)}${r}/${total.ref},0)`, v: total.value ? sum / total.value : 0 }, totalNum('0.0%'));
  ws.set({ r, c: c + 3 }, null, S.total);
  ws.height(r, 22);
  ws.rule(`${colName(c + 1)}${start}:${colName(c + 1)}${end}`, { type: 'bar', color: barColor });
  const sheet = quote(ws.name);
  return {
    next: r + 2,
    labels: categories.map((x) => x.label),
    values: categories.map((x) => x.count),
    labelRef: `${sheet}!$${colName(c)}$${start}:$${colName(c)}$${end}`,
    valueRef: `${sheet}!$${colName(c + 1)}$${start}:$${colName(c + 1)}$${end}`,
    start,
    end,
  };
}

/** Compte par mois : libellé en texte (pour les graphiques), séries en formules COUNTIFS sur la colonne de dates */
function byMonth(ws, { row, col = 2, title, months, series }) {
  const c = col;
  const helper = c + 2 + series.length;
  let r = row;
  ws.merge(`${colName(c)}${r}:${colName(helper)}${r}`, title, S.section);
  ws.height(r, 24);
  r += 1;
  ws.set({ r, c }, 'Mois', S.th);
  series.forEach((s, i) => ws.set({ r, c: c + 1 + i }, s.name, S.thRight));
  ws.set({ r, c: c + 1 + series.length }, 'Cumul', S.thRight);
  ws.set({ r, c: helper }, 'Début du mois', { ...S.thRight, font: { bold: true, size: 9, color: 'C7D2E0' } });
  ws.height(r, 24);
  r += 1;
  const start = r;
  let cumul = 0;
  months.forEach((m, k) => {
    const a = `${colName(helper)}${r}`;
    ws.set({ r, c }, m.label, S.td);
    ws.set({ r, c: helper }, serial(`${m.key}-01`), { border: { bottom: 'thin:E5E7EB' }, align: { h: 'right', v: 'center', indent: 1 }, font: { size: 9, color: C.muted }, numFmt: 'dd/mm/yyyy' });
    series.forEach((s, i) => {
      ws.set({ r, c: c + 1 + i }, { f: `COUNTIFS(${s.dateRef},">="&${a},${s.dateRef},"<"&EDATE(${a},1)${s.extra ? `,${s.extra}` : ''})`, v: s.counts[k] }, tdNum('#,##0'));
    });
    cumul += series[0].counts[k];
    const cumulCell = k === 0 ? `${colName(c + 1)}${r}` : `${colName(c + 1 + series.length)}${r - 1}+${colName(c + 1)}${r}`;
    ws.set({ r, c: c + 1 + series.length }, { f: cumulCell, v: cumul }, tdNum('#,##0'));
    r += 1;
  });
  const end = r - 1;
  ws.set({ r, c }, `Total sur ${months.length} mois`, S.total);
  series.forEach((s, i) => {
    const L = colName(c + 1 + i);
    ws.set({ r, c: c + 1 + i }, { f: `SUM(${L}${start}:${L}${end})`, v: s.counts.reduce((a, b) => a + b, 0) }, totalNum('#,##0'));
  });
  ws.set({ r, c: c + 1 + series.length }, null, S.total);
  ws.set({ r, c: helper }, null, S.total);
  ws.height(r, 22);
  series.forEach((s, i) => ws.rule(`${colName(c + 1 + i)}${start}:${colName(c + 1 + i)}${end}`, { type: 'bar', color: i === 0 ? '8FB8E8' : 'F2D675' }));
  const sheet = quote(ws.name);
  return {
    next: r + 2,
    labels: months.map((m) => m.label),
    labelRef: `${sheet}!$${colName(c)}$${start}:$${colName(c)}$${end}`,
    seriesRefs: series.map((s, i) => `${sheet}!$${colName(c + 1 + i)}$${start}:$${colName(c + 1 + i)}$${end}`),
    nameRefs: series.map((s, i) => `${sheet}!$${colName(c + 1 + i)}$${start - 1}`),
    start,
    end,
  };
}

/** Feuille « À propos de ce fichier » : contenu, définitions, confidentialité */
function aboutSheet(wb, { title, who, when, sections, confidential }) {
  const ws = wb.sheet('À propos', { tab: C.muted, landscape: false });
  ws.width('A', 2.5).width('B', 28).width('C', 90);
  ws.merge('B2:C3', 'À propos de ce fichier', S.banner);
  ws.height(2, 24).height(3, 24);
  ws.merge('B4:C4', `${title} · généré le ${when} par ${who}`, S.bannerSub);
  let r = 6;
  for (const [head, body] of sections) {
    ws.set({ r, c: 2 }, head, { font: { bold: true, color: C.navy }, align: { v: 'top', indent: 1 }, border: { bottom: 'thin:E5E7EB' } });
    ws.set({ r, c: 3 }, body, { ...S.tdWrap, font: { color: C.ink } });
    ws.height(r, Math.max(22, 18 * Math.ceil(String(body).length / 95)));
    r += 1;
  }
  if (confidential) {
    r += 1;
    ws.merge(`B${r}:C${r + 1}`, confidential, { font: { bold: true, color: C.red }, fill: C.redSoft, align: { h: 'left', v: 'center', wrap: true, indent: 1 }, border: { left: 'thick:B42318' } });
    ws.height(r, 24).height(r + 1, 24);
  }
  return ws;
}

/** Série de graphique prête à l'emploi */
const colorsFor = (n) => Array.from({ length: n }, (_, i) => PALETTE[i % PALETTE.length]);

/** Les n derniers mois (clé AAAA-MM, libellé court) jusqu'à la date donnée, du plus ancien au plus récent */
function lastMonths(untilKey, n) {
  const [y, m] = untilKey.split('-').map(Number);
  const names = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const out = [];
  for (let i = n - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    out.push({ key, label: `${names[d.getUTCMonth()]} ${d.getUTCFullYear()}` });
  }
  return out;
}

/** Compte par catégorie dans l'ordre voulu (les catégories absentes restent à 0) */
function tally(values, order) {
  const counts = new Map(order.map((o) => [o, 0]));
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts].map(([label, count]) => ({ label, count }));
}

/** Les n catégories les plus fréquentes, puis « Autres » */
function topN(values, n, { empty = 'Non renseigné' } = {}) {
  const map = new Map();
  for (const raw of values) {
    const v = String(raw || '').trim() || empty;
    map.set(v, (map.get(v) || 0) + 1);
  }
  const sorted = [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'fr'));
  const head = sorted.slice(0, n).map(([label, count]) => ({ label, count }));
  const rest = sorted.slice(n).reduce((s, [, c]) => s + c, 0);
  if (rest) head.push({ label: 'Autres', count: rest, other: true });
  return head;
}

module.exports = { Workbook, serial, colName, cellRef, quote, C, S, PALETTE, tdNum, totalNum, banner, tiles, section, insights, dataSheet, countBy, byMonth, aboutSheet, colorsFor, lastMonths, tally, topN };
