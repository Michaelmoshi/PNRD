'use strict';
// Générateur de classeurs Excel (.xlsx) sans dépendance : feuilles, styles, tableaux, mise en forme conditionnelle,
// liens internes et graphiques natifs (modifiables dans Excel). Le contenu est écrit en OOXML puis compressé en ZIP.
const { zip } = require('./zip');

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// le XML refuse les caractères de contrôle : on les retire du texte venu de la base
const clean = (s) => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '');
const esc = (s) => clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function colName(n) {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
const colIndex = (s) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const cellRef = (r, c) => `${colName(c)}${r}`;
function parseRef(ref) {
  const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref);
  if (!m) throw new Error(`Référence de cellule invalide : ${ref}`);
  return { c: colIndex(m[1]), r: Number(m[2]) };
}
function parseRange(range) {
  const [a, b = a] = range.split(':');
  return { from: parseRef(a), to: parseRef(b) };
}
const quote = (name) => `'${String(name).replace(/'/g, "''")}'`;

/** Date « murale » (AAAA-MM-JJ ou AAAA-MM-JJ HH:MM[:SS]) → numéro de série Excel, sans fuseau */
function serial(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(String(text || ''));
  if (!m) return null;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  return (ms - Date.UTC(1899, 11, 30)) / 864e5;
}

// ------------------------------------------------------------------ styles
const BUILTIN_FORMATS = { General: 0, '0': 1, '0.00': 2, '#,##0': 3, '#,##0.00': 4, '0%': 9, '0.00%': 10 };

class Styles {
  constructor() {
    this.fonts = [];
    this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    this.borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
    this.formats = new Map();
    this.xfs = [];
    this.keys = new Map();
    this.dxfs = [];
    this.font({});                                  // la police 0 est celle de toutes les cellules sans style
    this.xf({});
  }

  index(list, xml) {
    let i = list.indexOf(xml);
    if (i < 0) { list.push(xml); i = list.length - 1; }
    return i;
  }

  font(f = {}) {
    const { name = 'Calibri', size = 11, bold, italic, underline, color = '1F2937' } = f;
    return this.index(this.fonts, `<font>${bold ? '<b/>' : ''}${italic ? '<i/>' : ''}${underline ? '<u/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="${name}"/><family val="2"/></font>`);
  }

  fill(color) {
    if (!color) return 0;
    return this.index(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${color}"/><bgColor indexed="64"/></patternFill></fill>`);
  }

  border(b) {
    if (!b) return 0;
    const side = (name, spec) => {
      if (!spec) return `<${name}/>`;
      const [style, color = 'D9DEE5'] = spec.split(':');
      return `<${name} style="${style}"><color rgb="FF${color}"/></${name}>`;
    };
    const all = typeof b === 'string' ? { left: b, right: b, top: b, bottom: b } : b;
    return this.index(this.borders, `<border>${side('left', all.left)}${side('right', all.right)}${side('top', all.top)}${side('bottom', all.bottom)}<diagonal/></border>`);
  }

  format(code) {
    if (!code) return 0;
    if (code in BUILTIN_FORMATS) return BUILTIN_FORMATS[code];
    if (!this.formats.has(code)) this.formats.set(code, 164 + this.formats.size);
    return this.formats.get(code);
  }

  /** Enregistre un style de cellule et renvoie son numéro (les styles identiques sont partagés) */
  xf(style = {}) {
    const key = JSON.stringify(style);
    if (this.keys.has(key)) return this.keys.get(key);
    const font = this.font(style.font);
    const fill = this.fill(style.fill);
    const border = this.border(style.border);
    const fmt = this.format(style.numFmt);
    const a = style.align;
    const align = a ? `<alignment${a.h ? ` horizontal="${a.h}"` : ''}${a.v ? ` vertical="${a.v}"` : ''}${a.wrap ? ' wrapText="1"' : ''}${a.indent ? ` indent="${a.indent}"` : ''}/>` : '';
    const xml = `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${fmt ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${a ? ' applyAlignment="1"' : ''}${align ? `>${align}</xf>` : '/>'}`;
    this.xfs.push(xml);
    this.keys.set(key, this.xfs.length - 1);
    return this.xfs.length - 1;
  }

  /** Style appliqué par une règle de mise en forme conditionnelle */
  dxf({ color, bg, bold }) {
    const xml = `<dxf>${color || bold ? `<font>${bold ? '<b/>' : ''}${color ? `<color rgb="FF${color}"/>` : ''}</font>` : ''}${bg ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${bg}"/><bgColor rgb="FF${bg}"/></patternFill></fill>` : ''}</dxf>`;
    return this.index(this.dxfs, xml);
  }

  xml() {
    const formats = [...this.formats].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(code)}"/>`).join('');
    return `${XML}<styleSheet xmlns="${NS}">`
      + (formats ? `<numFmts count="${this.formats.size}">${formats}</numFmts>` : '')
      + `<fonts count="${this.fonts.length}">${this.fonts.join('')}</fonts>`
      + `<fills count="${this.fills.length}">${this.fills.join('')}</fills>`
      + `<borders count="${this.borders.length}">${this.borders.join('')}</borders>`
      + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
      + `<cellXfs count="${this.xfs.length}">${this.xfs.join('')}</cellXfs>`
      + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>'
      + `<dxfs count="${this.dxfs.length}">${this.dxfs.join('')}</dxfs>`
      + '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>';
  }
}

// ------------------------------------------------------------------ graphiques
const FONT = 'Calibri';
const solid = (c) => `<a:solidFill><a:srgbClr val="${c}"/></a:solidFill>`;
const textProps = (size, color = '4B5563', bold = false) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${size}" b="${bold ? 1 : 0}">${solid(color)}<a:latin typeface="${FONT}"/></a:defRPr></a:pPr><a:endParaRPr lang="fr-FR"/></a:p></c:txPr>`;
const strRef = (ref, values) => `<c:strRef><c:f>${esc(ref)}</c:f><c:strCache><c:ptCount val="${values.length}"/>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v ?? '')}</c:v></c:pt>`).join('')}</c:strCache></c:strRef>`;
const numRef = (ref, values, fmt = 'General') => `<c:numRef><c:f>${esc(ref)}</c:f><c:numCache><c:formatCode>${esc(fmt)}</c:formatCode><c:ptCount val="${values.length}"/>${values.map((v, i) => (v == null ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join('')}</c:numCache></c:numRef>`;

/**
 * Graphique natif. opts : { type: 'col' | 'bar' | 'line' | 'pie' | 'doughnut', title, stacked, legend: 'b' | 'r' | false,
 *   labels, labelFmt, majorUnit, from: 'B14', to: 'G30',
 *   series: [{ name, nameRef?, cats: { ref, values }, vals: { ref, values, fmt? }, color, pointColors? }] }
 */
function chartXml(ch) {
  const pie = ch.type === 'pie' || ch.type === 'doughnut';
  const horizontal = ch.type === 'bar';
  const line = ch.type === 'line';
  const AX1 = 50010001;
  const AX2 = 50010002;
  // effectifs entiers et petits : l'axe monte de 1 en 1 (sinon Excel propose 0,2 ; 0,4…)
  const numbers = ch.series.flatMap((s) => s.vals.values).filter((v) => typeof v === 'number');
  const top = numbers.length ? Math.max(...(ch.stacked ? [numbers.reduce((a, b) => a + b, 0)] : numbers)) : 0;
  if (!ch.majorUnit && !pie && numbers.every(Number.isInteger) && top <= 8) ch.majorUnit = 1;

  const labels = (s) => {
    if (!ch.labels) return '';
    const fmt = ch.labelFmt || '#,##0;-#,##0;;';        // les zéros ne s'écrivent pas
    let pos = '';
    if (!pie) pos = line ? '<c:dLblPos val="t"/>' : ch.stacked ? '<c:dLblPos val="ctr"/>' : '<c:dLblPos val="outEnd"/>';
    else if (ch.type === 'pie') pos = '<c:dLblPos val="bestFit"/>';
    const percent = pie ? 1 : 0;
    return `<c:dLbls><c:numFmt formatCode="${esc(pie ? '0%;;;' : fmt)}" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${textProps(900, pie ? 'FFFFFF' : '1F2937', true)}${pos}<c:showLegendKey val="0"/><c:showVal val="${percent ? 0 : 1}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="${percent}"/><c:showBubbleSize val="0"/></c:dLbls>`;
  };

  const series = ch.series.map((s, i) => {
    const color = s.color || '00529B';
    const name = s.nameRef ? `<c:tx>${strRef(s.nameRef, [s.name])}</c:tx>` : `<c:tx><c:v>${esc(s.name || `Série ${i + 1}`)}</c:v></c:tx>`;
    const head = `<c:idx val="${i}"/><c:order val="${i}"/>${name}`;
    const cat = `<c:cat>${strRef(s.cats.ref, s.cats.values)}</c:cat>`;
    const val = `<c:val>${numRef(s.vals.ref, s.vals.values, s.vals.fmt)}</c:val>`;
    if (pie) {
      const points = (s.pointColors || []).map((c, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr>${solid(c)}<a:ln w="19050">${solid('FFFFFF')}</a:ln></c:spPr></c:dPt>`).join('');
      return `<c:ser>${head}${points}${labels(s)}${cat}${val}</c:ser>`;
    }
    if (line) {
      return `<c:ser>${head}<c:spPr><a:ln w="31750" cap="rnd">${solid(color)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="7"/><c:spPr>${solid(color)}<a:ln w="12700">${solid('FFFFFF')}</a:ln></c:spPr></c:marker>${labels(s)}${cat}${val}<c:smooth val="0"/></c:ser>`;
    }
    const points = (s.pointColors || []).map((c, k) => `<c:dPt><c:idx val="${k}"/><c:invertIfNegative val="0"/><c:bubble3D val="0"/><c:spPr>${solid(c)}</c:spPr></c:dPt>`).join('');
    return `<c:ser>${head}<c:spPr>${solid(color)}</c:spPr><c:invertIfNegative val="0"/>${points}${labels(s)}${cat}${val}</c:ser>`;
  }).join('');

  let plot;
  if (pie) {
    plot = ch.type === 'pie'
      ? `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`
      : `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="58"/></c:doughnutChart>`;
  } else {
    const axes = `<c:axId val="${AX1}"/><c:axId val="${AX2}"/>`;
    const body = line
      ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axes}</c:lineChart>`
      : `<c:barChart><c:barDir val="${horizontal ? 'bar' : 'col'}"/><c:grouping val="${ch.stacked ? 'stacked' : 'clustered'}"/><c:varyColors val="0"/>${series}<c:gapWidth val="${ch.gap || 55}"/>${ch.stacked ? '<c:overlap val="100"/>' : ''}${axes}</c:barChart>`;
    const catAx = `<c:catAx><c:axId val="${AX1}"/><c:scaling><c:orientation val="${horizontal ? 'maxMin' : 'minMax'}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? 'l' : 'b'}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln w="9525">${solid('D1D5DB')}</a:ln></c:spPr>${textProps(900)}<c:crossAx val="${AX2}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`;
    const valAx = `<c:valAx><c:axId val="${AX2}"/><c:scaling><c:orientation val="minMax"/>${ch.max != null ? `<c:max val="${ch.max}"/>` : ''}<c:min val="0"/></c:scaling><c:delete val="${horizontal ? 1 : 0}"/><c:axPos val="${horizontal ? 'b' : 'l'}"/>${horizontal ? '' : `<c:majorGridlines><c:spPr><a:ln w="6350">${solid('E5E7EB')}</a:ln></c:spPr></c:majorGridlines>`}<c:numFmt formatCode="${esc(ch.axisFmt || 'General')}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${textProps(900)}<c:crossAx val="${AX1}"/><c:crosses val="${horizontal ? 'max' : 'autoZero'}"/><c:crossBetween val="between"/>${ch.majorUnit ? `<c:majorUnit val="${ch.majorUnit}"/>` : ''}</c:valAx>`;
    plot = body + catAx + valAx;
  }

  const title = ch.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1300" b="1"/></a:pPr><a:r><a:rPr lang="fr-FR" sz="1300" b="1">${solid('003B70')}<a:latin typeface="${FONT}"/></a:rPr><a:t>${esc(ch.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    : '<c:autoTitleDeleted val="1"/>';
  const legendPos = ch.legend === undefined ? (pie || ch.series.length > 1 ? 'b' : false) : ch.legend;
  const legend = legendPos ? `<c:legend><c:legendPos val="${legendPos}"/><c:overlay val="0"/>${textProps(900)}</c:legend>` : '';

  return `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}"><c:date1904 val="0"/><c:lang val="fr-FR"/><c:roundedCorners val="0"/>`
    + `<c:chart>${title}<c:plotArea><c:layout/>${plot}<c:spPr><a:noFill/></c:spPr></c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart>`
    + `<c:spPr>${solid('FFFFFF')}<a:ln w="9525">${solid('E2E6EC')}</a:ln></c:spPr>`
    + `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="900"><a:latin typeface="${FONT}"/></a:defRPr></a:pPr><a:endParaRPr lang="fr-FR"/></a:p></c:txPr></c:chartSpace>`;
}

// ------------------------------------------------------------------ feuille
class Sheet {
  constructor(book, name, options = {}) {
    if (!name || name.length > 31 || /[[\]:*?/\\]/.test(name)) throw new Error(`Nom de feuille invalide : ${name}`);
    this.book = book;
    this.name = name;
    this.options = options;
    this.rows = new Map();
    this.widths = new Map();
    this.heights = new Map();
    this.merges = [];
    this.rules = [];
    this.links = [];
    this.charts = [];
    this.tables = [];
    this.pane = null;
    this.filter = null;
  }

  /** Écrit une valeur (texte, nombre, booléen, { f, v } pour une formule) avec un style */
  set(ref, value, style) {
    const { r, c } = typeof ref === 'string' ? parseRef(ref) : ref;
    if (!this.rows.has(r)) this.rows.set(r, new Map());
    this.rows.get(r).set(c, { value, s: style ? this.book.styles.xf(style) : 0 });
    return this;
  }

  /** Applique un style à toutes les cellules d'une plage (en gardant leur contenu) */
  paint(range, style) {
    const { from, to } = parseRange(range);
    const s = this.book.styles.xf(style);
    for (let r = from.r; r <= to.r; r += 1) {
      if (!this.rows.has(r)) this.rows.set(r, new Map());
      const row = this.rows.get(r);
      for (let c = from.c; c <= to.c; c += 1) row.set(c, { value: row.get(c)?.value ?? null, s });
    }
    return this;
  }

  merge(range, value, style) {
    const { from } = parseRange(range);
    if (style) this.paint(range, style);
    if (value !== undefined) this.set(cellRef(from.r, from.c), value, style);
    this.merges.push(range);
    return this;
  }

  width(col, w) { this.widths.set(typeof col === 'string' ? colIndex(col) : col, w); return this; }
  height(row, h) { this.heights.set(row, h); return this; }
  freeze(row, col = 0) { this.pane = { row, col }; return this; }
  autoFilter(range) { this.filter = range; return this; }

  /** rule : { type: 'equal' | 'contains' | 'expr' | 'bar' | 'scale', ... } */
  rule(range, rule) { this.rules.push({ range, ...rule }); return this; }
  link(ref, target, text, style) {
    this.set(ref, text, style);
    this.links.push({ ref, location: target, display: text });
    return this;
  }

  chart(opts) { this.charts.push(opts); return this; }

  /** Tableau Excel (filtres, lignes alternées) sur une plage dont la première ligne contient les titres */
  table(name, range, style = 'TableStyleLight1') {
    this.tables.push({ name, range, style });
    return this;
  }

  dimension() {
    let maxR = 1;
    let maxC = 1;
    for (const [r, row] of this.rows) for (const c of row.keys()) { maxR = Math.max(maxR, r); maxC = Math.max(maxC, c); }
    return `A1:${cellRef(maxR, maxC)}`;
  }

  cellXml(r, c, cell) {
    const attrs = `r="${cellRef(r, c)}"${cell.s ? ` s="${cell.s}"` : ''}`;
    const v = cell.value;
    if (v === null || v === undefined || v === '') return `<c ${attrs}/>`;
    if (typeof v === 'object' && v.f !== undefined) {
      const f = `<f>${esc(v.f)}</f>`;
      if (typeof v.v === 'string') return `<c ${attrs} t="str">${f}<v>${esc(v.v)}</v></c>`;
      if (typeof v.v === 'boolean') return `<c ${attrs} t="b">${f}<v>${v.v ? 1 : 0}</v></c>`;
      if (typeof v.v === 'number' && Number.isFinite(v.v)) return `<c ${attrs}>${f}<v>${v.v}</v></c>`;
      return `<c ${attrs}>${f}</c>`;
    }
    if (typeof v === 'number') return Number.isFinite(v) ? `<c ${attrs}><v>${v}</v></c>` : `<c ${attrs}/>`;
    if (typeof v === 'boolean') return `<c ${attrs} t="b"><v>${v ? 1 : 0}</v></c>`;
    return `<c ${attrs} t="s"><v>${this.book.sharedString(String(v).slice(0, 32000))}</v></c>`;
  }

  xml(ids) {
    const { tab, grid = false, zoom = 100, landscape = true } = this.options;
    const data = [...this.rows.keys()].sort((a, b) => a - b).map((r) => {
      const row = this.rows.get(r);
      const ht = this.heights.get(r);
      const cells = [...row.keys()].sort((a, b) => a - b).map((c) => this.cellXml(r, c, row.get(c))).join('');
      return `<row r="${r}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cells}</row>`;
    }).join('');
    const cols = [...this.widths].sort((a, b) => a[0] - b[0]).map(([c, w]) => `<col min="${c}" max="${c}" width="${w}" customWidth="1"/>`).join('');

    let view = `<sheetView${grid ? '' : ' showGridLines="0"'}${ids.selected ? ' tabSelected="1"' : ''} zoomScale="${zoom}" zoomScaleNormal="${zoom}" workbookViewId="0">`;
    if (this.pane) {
      const { row, col } = this.pane;
      const top = cellRef(row + 1, col + 1);
      const active = row && col ? 'bottomRight' : row ? 'bottomLeft' : 'topRight';
      view += `<pane${col ? ` xSplit="${col}"` : ''}${row ? ` ySplit="${row}"` : ''} topLeftCell="${top}" activePane="${active}" state="frozen"/><selection pane="${active}" activeCell="${top}" sqref="${top}"/>`;
    }
    view += '</sheetView>';

    let priority = 1;
    const dxf = this.book.styles;
    const rules = this.rules.map((q) => {
      const first = parseRange(q.range).from;
      const top = cellRef(first.r, first.c);
      let body;
      if (q.type === 'equal') body = `<cfRule type="cellIs" dxfId="${dxf.dxf(q)}" priority="${priority}" operator="equal"><formula>${esc(`"${q.value}"`)}</formula></cfRule>`;
      else if (q.type === 'contains') body = `<cfRule type="containsText" dxfId="${dxf.dxf(q)}" priority="${priority}" operator="containsText" text="${esc(q.value)}"><formula>NOT(ISERROR(SEARCH("${esc(q.value)}",${top})))</formula></cfRule>`;
      else if (q.type === 'expr') body = `<cfRule type="expression" dxfId="${dxf.dxf(q)}" priority="${priority}"><formula>${esc(q.formula)}</formula></cfRule>`;
      else if (q.type === 'bar') body = `<cfRule type="dataBar" priority="${priority}"><dataBar><cfvo type="num" val="0"/><cfvo type="${q.max == null ? 'max' : 'num'}"${q.max == null ? '' : ` val="${q.max}"`}/><color rgb="FF${q.color || '8FB8E8'}"/></dataBar></cfRule>`;
      else if (q.type === 'scale') body = `<cfRule type="colorScale" priority="${priority}"><colorScale><cfvo type="min"/><cfvo type="max"/><color rgb="FF${q.low || 'FFFFFF'}"/><color rgb="FF${q.high || '00529B'}"/></colorScale></cfRule>`;
      else throw new Error(`Règle inconnue : ${q.type}`);
      priority += 1;
      return `<conditionalFormatting sqref="${q.range}">${body}</conditionalFormatting>`;
    }).join('');

    const hyperlinks = this.links.length ? `<hyperlinks>${this.links.map((l) => `<hyperlink ref="${l.ref}" location="${esc(l.location)}" display="${esc(l.display)}"/>`).join('')}</hyperlinks>` : '';
    const merges = this.merges.length ? `<mergeCells count="${this.merges.length}">${this.merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    const tables = ids.tables.length ? `<tableParts count="${ids.tables.length}">${ids.tables.map((id) => `<tablePart r:id="${id}"/>`).join('')}</tableParts>` : '';

    return `${XML}<worksheet xmlns="${NS}" xmlns:r="${NS_R}">`
      + `<sheetPr>${tab ? `<tabColor rgb="FF${tab}"/>` : ''}<pageSetUpPr fitToPage="1"/></sheetPr>`
      + `<dimension ref="${this.dimension()}"/><sheetViews>${view}</sheetViews><sheetFormatPr defaultRowHeight="15"/>`
      + (cols ? `<cols>${cols}</cols>` : '')
      + `<sheetData>${data}</sheetData>`
      + (this.filter ? `<autoFilter ref="${this.filter}"/>` : '')
      + merges + rules + hyperlinks
      + '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>'
      + `<pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>`
      + `<headerFooter><oddFooter>&amp;L&amp;8${esc(this.book.title)}&amp;R&amp;8Page &amp;P / &amp;N</oddFooter></headerFooter>`
      + (ids.drawing ? `<drawing r:id="${ids.drawing}"/>` : '')
      + tables
      + '</worksheet>';
  }
}

// ------------------------------------------------------------------ classeur
class Workbook {
  constructor({ title = 'Classeur', author = 'Console PNRD', company = '' } = {}) {
    this.title = title;
    this.author = author;
    this.company = company;
    this.styles = new Styles();
    this.sheets = [];
    this.strings = new Map();
  }

  sheet(name, options) {
    const sheet = new Sheet(this, name, options);
    this.sheets.push(sheet);
    return sheet;
  }

  sharedString(text) {
    if (!this.strings.has(text)) this.strings.set(text, this.strings.size);
    return this.strings.get(text);
  }

  write() {
    const files = [];
    const content = [];
    const add = (name, data, type) => { files.push({ name, data }); if (type) content.push(`<Override PartName="/${name}" ContentType="${type}"/>`); };

    let chartCount = 0;
    let tableCount = 0;
    let drawingCount = 0;
    const sheetsXml = [];

    this.sheets.forEach((sheet, index) => {
      const rels = [];
      const ids = { selected: index === 0, tables: [], drawing: null };

      if (sheet.charts.length) {
        drawingCount += 1;
        ids.drawing = `rId${rels.length + 1}`;
        rels.push(`<Relationship Id="${ids.drawing}" Type="${REL}/drawing" Target="../drawings/drawing${drawingCount}.xml"/>`);
        const anchors = [];
        const drawingRels = [];
        sheet.charts.forEach((ch, k) => {
          chartCount += 1;
          add(`xl/charts/chart${chartCount}.xml`, chartXml(ch), 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml');
          drawingRels.push(`<Relationship Id="rId${k + 1}" Type="${REL}/chart" Target="../charts/chart${chartCount}.xml"/>`);
          const from = parseRef(ch.from);
          const to = parseRef(ch.to);
          anchors.push(`<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${from.c - 1}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${from.r - 1}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${to.c}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${to.r}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>`
            + `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${k + 2}" name="Graphique ${k + 1}" descr="${esc(ch.title || 'Graphique')}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${k + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`);
        });
        add(`xl/drawings/drawing${drawingCount}.xml`, `${XML}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}">${anchors.join('')}</xdr:wsDr>`, 'application/vnd.openxmlformats-officedocument.drawing+xml');
        add(`xl/drawings/_rels/drawing${drawingCount}.xml.rels`, `${XML}<Relationships xmlns="${NS_REL}">${drawingRels.join('')}</Relationships>`);
      }

      for (const t of sheet.tables) {
        tableCount += 1;
        const { from, to } = parseRange(t.range);
        const names = [];
        for (let c = from.c; c <= to.c; c += 1) {
          const cell = sheet.rows.get(from.r)?.get(c);
          const text = cell && typeof cell.value === 'string' ? cell.value : `Colonne ${c - from.c + 1}`;
          let unique = text;
          for (let n = 2; names.includes(unique); n += 1) unique = `${text} (${n})`;
          names.push(unique);
          if (cell) cell.value = unique;                // l'en-tête de la cellule doit être identique au nom de colonne
        }
        add(`xl/tables/table${tableCount}.xml`, `${XML}<table xmlns="${NS}" id="${tableCount}" name="${esc(t.name)}" displayName="${esc(t.name)}" ref="${t.range}" totalsRowShown="0"><autoFilter ref="${t.range}"/><tableColumns count="${names.length}">${names.map((n, i) => `<tableColumn id="${i + 1}" name="${esc(n)}"/>`).join('')}</tableColumns><tableStyleInfo name="${t.style}" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml');
        const id = `rId${rels.length + 1}`;
        rels.push(`<Relationship Id="${id}" Type="${REL}/table" Target="../tables/table${tableCount}.xml"/>`);
        ids.tables.push(id);
      }

      sheetsXml.push(sheet.xml(ids));
      add(`xl/worksheets/sheet${index + 1}.xml`, sheetsXml[index], 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml');
      if (rels.length) add(`xl/worksheets/_rels/sheet${index + 1}.xml.rels`, `${XML}<Relationships xmlns="${NS_REL}">${rels.join('')}</Relationships>`);
    });

    const n = this.sheets.length;
    add('xl/workbook.xml', `${XML}<workbook xmlns="${NS}" xmlns:r="${NS_R}"><workbookPr/><bookViews><workbookView activeTab="0" xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets>${this.sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml');
    add('xl/_rels/workbook.xml.rels', `${XML}<Relationships xmlns="${NS_REL}">${this.sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${n + 1}" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId${n + 2}" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/></Relationships>`);
    add('xl/styles.xml', this.styles.xml(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml');

    const strings = [...this.strings.keys()].map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`).join('');
    add('xl/sharedStrings.xml', `${XML}<sst xmlns="${NS}" count="${this.strings.size}" uniqueCount="${this.strings.size}">${strings}</sst>`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml');

    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    add('docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(this.title)}</dc:title><dc:creator>${esc(this.author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`, 'application/vnd.openxmlformats-package.core-properties+xml');
    add('docProps/app.xml', `${XML}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Console PNRD</Application>${this.company ? `<Company>${esc(this.company)}</Company>` : ''}</Properties>`, 'application/vnd.openxmlformats-officedocument.extended-properties+xml');
    add('_rels/.rels', `${XML}<Relationships xmlns="${NS_REL}"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${REL}/extended-properties" Target="docProps/app.xml"/></Relationships>`);

    const types = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${content.join('')}</Types>`;
    return zip([{ name: '[Content_Types].xml', data: types }, ...files]);
  }
}

module.exports = { Workbook, serial, colName, colIndex, cellRef, parseRef, parseRange, quote, esc };
